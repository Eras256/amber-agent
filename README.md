# Amber

**An agent that knows what it doesn't need to know.**

Amber is an AI agent that trades only its own team funds on Hedera. Before every trade, the model
(Claude Opus 5.5) decides whether paying for an extra quote could change its mind, writes down
what would, and only then proposes a swap or a hold. A deterministic policy decides ALLOWED, WAIT
or DENY before anything is signed. Every decision is written to the Hedera Consensus Service (HCS)
as a signed, chained, tamper-evident receipt.

Three things set it apart:

- **It decides what is worth knowing, and you can grade it.** With only free data, the model
  decides whether an independent quote, paid over x402, could change its action. The receipt keeps
  its reason, the sentence it wrote on what would change its mind, its proposal before and after
  the quote, and whether the quote changed it. A fixed rule would buy whenever the market is
  volatile; anyone can count how often the model disagreed, and whether it was right to.
- **The network enforces the approval, not a contract we wrote.** The swap funds sit in a vault
  whose key is a 2-of-2 KeyList (agent + human approver). The agent can only schedule a swap
  (ScheduleCreate). Hedera runs it after the human signs (ScheduleSign). The swap itself goes
  through SaucerSwap's own router.
- **Every decision is on HCS, including the ones we refused.** Denials, holds, malformed model
  output, pending approvals and the data it chose not to buy get a receipt too, on a topic with no admin key, so the log cannot
  be edited or deleted.

> Status: built during ETHGlobal Agentic Markets (Dec 3-6, 2026). Planning documents were drafted
> before the start; all code was written during the event. Running on Hedera **mainnet and testnet**.
> On mainnet every receipt is a decision by **Claude Opus 5.5**, including a swap a human approved
> through the vault (see [Mainnet](#mainnet)). On testnet, from receipt #41 on, the decisions are by
> Claude Opus 5.5 (label `model:claude-opus-5-5`); receipts #1 to #39 are self-tests or **scripted**
> proposals, labeled as such.

- Decisions page: [amberagent.vercel.app](https://amberagent.vercel.app). Read-only: it
  reads the mainnet and testnet topics from the public mirror node and re-checks every receipt's
  hash, signature, chain and approvals in your browser as soon as it loads. No wallet, no keys.
- Proof page: [amberagent.vercel.app/#/proof](https://amberagent.vercel.app/#/proof). Every
  on-chain claim in this README, testnet and mainnet, with its mirror node record, fetched and
  checked in your browser. The same list is in [Verify it yourself](#verify-it-yourself).
- Network: **mainnet** and testnet. On mainnet, Claude Opus 5.5 made 15 decisions on 6 Dec 2026,
  including one swap a human approved through the vault and Hedera executed, and eight it proposed
  that the policy refused ([receipts on the mirror node](https://mainnet.mirrornode.hedera.com/api/v1/topics/0.0.10977539/messages?limit=100); see [Mainnet](#mainnet)).
  The switch in the page's nav shows either network.
- Receipts topics: testnet [0.0.11718389](https://hashscan.io/testnet/topic/0.0.11718389), mainnet
  [0.0.10977539](https://hashscan.io/mainnet/topic/0.0.10977539).
- Grade sheet: the decisions page downloads every decision on both networks as CSV or JSON (who
  proposed it, the data decision and its reason, what the old rule would have done, the policy
  reason, transactions, and the verification result), built in your browser from the mirror node.
- For AI reviewers: [llms.txt](./llms.txt) in this repo, also served at
  [amberagent.vercel.app/llms.txt](https://amberagent.vercel.app/llms.txt). Plain text, every link.

## For judges: check it and try it in 5 minutes

Nothing here needs a wallet or an account until step 5.

1. **Open the [decisions page](https://amberagent.vercel.app/#/decisions).** It reads the topic from the public mirror
   node and verifies every receipt in your browser as it loads (hash, signature, chain link, who
   paid): every row should say PASS.
2. **Open the [proof page](https://amberagent.vercel.app/#/proof).** Every on-chain claim in this README, testnet and
   mainnet, with its mirror node JSON and HashScan link. The page fetches each record and checks it
   in front of you.
3. **Read the model's own reasoning** in a signed receipt: [receipt #80](https://amberagent.vercel.app/#/r/80) (it chose
   not to buy the quote, and wrote what would change its mind) or [receipt #74](https://amberagent.vercel.app/#/r/74) (a
   swap it proposed, executed in [#77](https://amberagent.vercel.app/#/r/77)), or [receipt #122](https://amberagent.vercel.app/#/r/122)
   (a swap it proposed that waited in the vault until a human co-signed it, executed in
   [#125](https://amberagent.vercel.app/#/r/125)). "Raw receipt JSON" at the bottom is the
   exact document on HCS.
4. **Try to fake a receipt.** On any receipt page, "Try to fake this receipt" edits a copy in your
   browser: change the amount and the hash no longer matches; recompute the hash too and the
   signature no longer matches the agent's key. Nothing is sent anywhere.
5. **Leave your own receipts, on testnet** (about 10 minutes; a free ECDSA testnet account from
   [portal.hedera.com](https://portal.hedera.com) is enough, no Claude key needed in scripted mode):

   ```bash
   git clone https://github.com/Eras256/amber-agent.git && cd amber-agent && npm ci
   mkdir -p ~/.amber-keys && printf 'HEDERA_OPERATOR_ID=0.0.x\nHEDERA_OPERATOR_KEY=0x...\n' > ~/.amber-keys/hedera-testnet.env
   npm run -w @amber/agent topic:create        # prints your topic id; add AMBER_TOPIC_ID=0.0.y to that file
   npm run -w @amber/agent receipt:selftest    # one signed receipt on your topic
   npm run -w @amber/agent setup:associate     # optional: lets the agent hold SAUCE, so swaps can succeed
   AGENT_LLM_PROVIDER=scripted npm run -w @amber/agent loop -- --ticks 3 --interval 20
   ```

   Then open `https://amberagent.vercel.app/?topic=0.0.y&agent=0.0.x#/decisions` with your ids: the same page verifies
   your receipts. With `ANTHROPIC_API_KEY` set and no `AGENT_LLM_PROVIDER`, the loop asks Claude
   Opus 5.5 instead (about 4 US cents per decision).

   We ran exactly this from a fresh clone with a new account on 6 Dec 2026: account
   [0.0.11758293](https://hashscan.io/testnet/account/0.0.11758293), topic
   [0.0.11758296](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11758296/messages) with a self-test, ALLOWED, ENGINE_ERROR (the
   swap reverted because that account had not associated SAUCE), WAIT and DENY, all PASS on
   [the page](https://amberagent.vercel.app/?topic=0.0.11758296&agent=0.0.11758293#/decisions).

## For AI reviewers

[llms.txt](./llms.txt) (also at [amberagent.vercel.app/llms.txt](https://amberagent.vercel.app/llms.txt))
has the same facts as this README in plain text, with every mirror node link: what the project is
and what is different, where the receipts are on mainnet and testnet and what they show, **what
they do not show**, the approval proofs, the policy limits, the five steps to verify a receipt
without our page (canonical JSON, SHA-256, the signed statement, the EIP-191 signer, the `prev`
chain), how to run it yourself, and how AI was used. Every fact in it was read from the mirror
node on 6 Dec 2026.

## If the agent key is stolen

Whoever holds the agent key alone can create a schedule for a swap from the vault, and the
schedule waits there. Without the approver's signature Hedera does not run it, and when the WAIT
window ends it expires. The vault's key is visible on the mirror node
([testnet vault](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11740689), [mainnet vault](https://mainnet.mirrornode.hedera.com/api/v1/accounts/0.0.10977540)): it is a
threshold key of 2 with two keys, the agent's and the approver's.

What a stolen agent key can still do: spend the HBAR held in the agent's own account, which pays
fees and the small x402 data budget (about 5 HBAR on mainnet:
[agent account 0.0.10977533](https://mainnet.mirrornode.hedera.com/api/v1/accounts/0.0.10977533)). It cannot move the vault.

## First live run with the model (6 Dec 2026)

Receipts [#41](https://amberagent.vercel.app/#/r/41) to [#80](https://amberagent.vercel.app/#/r/80) on the testnet topic: 12 decisions by Claude Opus 5.5, 135 s apart,
with the x402 data seller switched on.

- The model was asked 12 times whether an extra quote was worth paying for. It bought it
  0 times and skipped it 12 times. In all 12 of those skips the old volatility rule
  would have paid: HBAR was in a full-strength downtrend in a volatile market, and the model judged
  that one quote could not change its decision.
- It proposed two swaps on its own, 1.5 HBAR into SAUCE each time, under the approval threshold; the policy
  allowed them and they were executed: [#56](https://amberagent.vercel.app/#/r/56) then [#59](https://amberagent.vercel.app/#/r/59) ([transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796538934-599520978)), [#74](https://amberagent.vercel.app/#/r/74) then [#77](https://amberagent.vercel.app/#/r/77) ([transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796539687-605324505)).
- The model did not buy the quote in this run, so no receipt shows the data changing a
  decision yet. The purchase path itself (policy check, payment, settlement) is shown by the scripted
  receipts [#37](https://amberagent.vercel.app/#/r/37) and [#39](https://amberagent.vercel.app/#/r/39).

| # | Outcome | Proposal | Data decision (old rule) | The model's reason | Proof (HCS message) |
| --- | --- | --- | --- | --- | --- |
| [41](https://amberagent.vercel.app/#/r/41) | HOLD | hold, confidence 0.8 | skip (rule: buy) | A single third-party quote would not overturn a strong downtrend signal in a volatile regime, so it would not change the hold decision. | [HashScan](https://hashscan.io/testnet/transaction/1796538202.859506104), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/41) |
| [44](https://amberagent.vercel.app/#/r/44) | HOLD | hold, confidence 0.8 | skip (rule: buy) | A single third-party quote would not overturn a strong downtrend signal in a volatile regime, so it is not worth the cost. | [HashScan](https://hashscan.io/testnet/transaction/1796538350.386933104), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/44) |
| [47](https://amberagent.vercel.app/#/r/47) | HOLD | hold, confidence 0.8 | skip (rule: buy) | A single independent HBAR/USD quote would not reverse a strength-1 downtrend in a volatile regime, so it is not worth the cost. | [HashScan](https://hashscan.io/testnet/transaction/1796538498.286915104), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/47) |
| [50](https://amberagent.vercel.app/#/r/50) | HOLD | hold, confidence 0.8 | skip (rule: buy) | With a full-strength downtrend in a volatile regime, a single third-party quote is very unlikely to justify a swap, so it is not worth the cost. | [HashScan](https://hashscan.io/testnet/transaction/1796538646.424818868), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/50) |
| [53](https://amberagent.vercel.app/#/r/53) | HOLD | hold, confidence 0.6 | skip (rule: buy) | A single third-party HBAR/USD quote would not overturn a strong downtrend in a volatile regime, so it is unlikely to change a hold and is not worth the cost. | [HashScan](https://hashscan.io/testnet/transaction/1796538794.400146478), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/53) |
| [56](https://amberagent.vercel.app/#/r/56) | ALLOWED | swap 1.5 HBAR, confidence 0.6 | skip (rule: buy) | A single third-party spot quote would not overturn a full-strength downtrend built from 21 samples, so the cost is not justified. | [HashScan](https://hashscan.io/testnet/transaction/1796538941.686863104), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/56) |
| [59](https://amberagent.vercel.app/#/r/59) | SIGNED | follow-up of #56: the swap was executed ([swap transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796538934-599520978)) | | | [HashScan](https://hashscan.io/testnet/transaction/1796538943.846768104), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/59) |
| [62](https://amberagent.vercel.app/#/r/62) | HOLD | hold, confidence 0.7 | skip (rule: buy) | A single third-party HBAR/USD quote would not overturn a strong downtrend signal in a volatile regime, so it is not worth the cost. | [HashScan](https://hashscan.io/testnet/transaction/1796539090.843306745), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/62) |
| [65](https://amberagent.vercel.app/#/r/65) | HOLD | hold, confidence 0.75 | skip (rule: buy) | A single third-party quote would not overturn a full-strength downtrend in a volatile regime, so the cost is not justified. | [HashScan](https://hashscan.io/testnet/transaction/1796539239.886808104), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/65) |
| [68](https://amberagent.vercel.app/#/r/68) | HOLD | hold, confidence 0.72 | skip (rule: buy) | A single third-party quote would not reverse a strength-1 downtrend in a volatile regime, so my hold would stand and the cost would be wasted. | [HashScan](https://hashscan.io/testnet/transaction/1796539387.006967104), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/68) |
| [71](https://amberagent.vercel.app/#/r/71) | HOLD | hold, confidence 0.65 | skip (rule: buy) | A single third-party quote would not settle what the allowed token is or how it behaves, so the hold would stand whatever the quote shows. | [HashScan](https://hashscan.io/testnet/transaction/1796539538.386915784), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/71) |
| [74](https://amberagent.vercel.app/#/r/74) | ALLOWED | swap 1.5 HBAR, confidence 0.55 | skip (rule: buy) | The quote could cost up to about 14% of this modest trade, and one spot price is unlikely to overturn a full-strength trend over 26 samples. | [HashScan](https://hashscan.io/testnet/transaction/1796539693.176863145), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/74) |
| [77](https://amberagent.vercel.app/#/r/77) | SIGNED | follow-up of #74: the swap was executed ([swap transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796539687-605324505)) | | | [HashScan](https://hashscan.io/testnet/transaction/1796539697.254605822), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/77) |
| [80](https://amberagent.vercel.app/#/r/80) | HOLD | hold, confidence 0.8 | skip (rule: buy) | A single third-party HBAR/USD quote would not turn a weak, volatile downtrend into a buy signal, so it is not worth the cost. | [HashScan](https://hashscan.io/testnet/transaction/1796539847.203028104), [mirror JSON](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages/80) |

The forecast was the same kind on every decision (volatile market, downtrend at full strength),
so this run does not show the model buying; it shows it declining to pay where the rule would have.

The number opens the receipt on the decisions page, decoded and verified. A receipt is 2 or 3 HCS
messages; the proof links open the first one (base64 on the mirror node). Each receipt's page on the decisions page shows the same fields, and the counts at the top of the
page are recomputed in the browser from the topic.

### Second testnet run, about an hour later

Receipts [#83](https://amberagent.vercel.app/#/r/83) to [#98](https://amberagent.vercel.app/#/r/98) ([mirror node](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages?sequencenumber=gte:83&limit=25)):
6 more decisions by Claude Opus 5.5, all holds. The market was still volatile, so the old rule
would have bought the quote every time; the model skipped it all 6 times. Across both runs: 18
decisions, 18 skips where the rule would have paid. In [#92](https://amberagent.vercel.app/#/r/92) it also weighed the price:
the quote "is not worth roughly 4% of the remaining balance".

### A swap by Claude, held in the vault, approved by a human

Third testnet run, in vault mode (new vault [0.0.11759529](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11759529), a 2-of-2
key of the agent and the human approver; [HashScan](https://hashscan.io/testnet/account/0.0.11759529)):

| Step | What happened | Record |
| --- | --- | --- |
| 1 | Claude Opus 5.5 proposed a 1 HBAR swap into SAUCE. In vault mode every swap waits, so the policy said WAIT and the agent scheduled that exact swap, paid by the vault | receipt [#122](https://amberagent.vercel.app/#/r/122), [schedule 0.0.11759639](https://testnet.mirrornode.hedera.com/api/v1/schedules/0.0.11759639) |
| 2 | The human approver read it and signed with ScheduleSign from their own account, 2.5 minutes later | [ScheduleSign](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11740674-1796547227-173311809) |
| 3 | Hedera ran the swap 1 ns after that signature, out of the vault | [scheduled transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796547076-838977415?scheduled=true): `CONTRACTCALL`, `SUCCESS`, `scheduled: true` |
| 4 | The agent read the schedule from the mirror node and published SIGNED | receipt [#125](https://amberagent.vercel.app/#/r/125) |

In #122 the model still skipped the paid quote, and said why: it "would cost about 7% of the remaining
balance", and one more price point was unlikely to change "a small defensive swap that already needs
human approval". The other seven decisions of that run (#101 to #119) were holds.

## Verify it yourself

Every claim below is a public mirror node record. The JSON links need no account and no
JavaScript.

| Claim | Mirror node (JSON) | Explorer |
| --- | --- | --- |
| The receipts topic has no admin key and only the agent can write to it | [topic](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389): `admin_key` is `null` | [HashScan](https://hashscan.io/testnet/topic/0.0.11718389) |
| A swap Claude proposed ran only after a human co-signed it, 2.5 minutes later | [schedule 0.0.11759639](https://testnet.mirrornode.hedera.com/api/v1/schedules/0.0.11759639): two `signatures`, `executed_timestamp` 1 ns after the second; [scheduled swap](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796547076-838977415?scheduled=true): `CONTRACTCALL`, `SUCCESS` (receipts [#122](https://amberagent.vercel.app/#/r/122) and [#125](https://amberagent.vercel.app/#/r/125)) | [HashScan](https://hashscan.io/testnet/schedule/0.0.11759639) |
| The vault needs 2 of 2 signatures | [account 0.0.11740689](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11740689): `key` starts `2a4e0802`, a threshold key with threshold 2; its first key is the [agent's](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11718367) (`035782e4...`) | [HashScan](https://hashscan.io/testnet/account/0.0.11740689) |
| A swap scheduled by the agent ran only after the approver signed | [schedule 0.0.11740724](https://testnet.mirrornode.hedera.com/api/v1/schedules/0.0.11740724): two `signatures`; `executed_timestamp` is 1 ns after the second (the approver's ScheduleSign) | [HashScan](https://hashscan.io/testnet/schedule/0.0.11740724) |
| The scheduled swap succeeded and paid out of the vault | [scheduled transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796450525-907412593?scheduled=true): `CONTRACTCALL`, `SUCCESS`, `scheduled: true` | |
| Same flow end to end with the real commands, on a vault that associated its token by co-signature | [schedule 0.0.11741343](https://testnet.mirrornode.hedera.com/api/v1/schedules/0.0.11741343), [vault 0.0.11741338](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11741338) | [HashScan](https://hashscan.io/testnet/schedule/0.0.11741343) |
| A refusal is on the record | [topic messages](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages?limit=25), seq 9: `DENY`, "token 0.0.666666 is not in the allowlist"; seq 21: `DENY`, rate limit | decisions page |
| A real swap after the policy said ALLOWED | [transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796334250-409489468): `CONTRACTCALL`, `SUCCESS` (receipts seq 17 and 19) | [HashScan](https://hashscan.io/testnet/transaction/1796334253.947785537) |
| A decision by Claude Opus 5.5, with its data decision and reason inside the signed record | [topic messages](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages?sequencenumber=gte:41&limit=25): label `model:claude-opus-5-5`, `infoPurchase.decidedBy: "model"` | decisions page |
| A swap the model proposed, executed | [transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796538934-599520978): `CONTRACTCALL`, `SUCCESS` (receipts #56 and #59) | [HashScan](https://hashscan.io/testnet/transaction/0.0.11718367@1796538934.599520978) |
| A swap the model proposed, executed | [transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796539687-605324505): `CONTRACTCALL`, `SUCCESS` (receipts #74 and #77) | [HashScan](https://hashscan.io/testnet/transaction/0.0.11718367@1796539687.605324505) |
| A paid x402 data call to a seller that is not ours | [transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.7162784-1796336234-796925415): 1,000,000 tinybar from the agent `0.0.11718367` to `0.0.11716440` (receipts seq 37 and 39) | |
| Claude's first mainnet swap ran only after a human co-signed it | [schedule 0.0.10979264](https://mainnet.mirrornode.hedera.com/api/v1/schedules/0.0.10979264): two `signatures`, `executed_timestamp` 1 ns after the second; [scheduled swap](https://mainnet.mirrornode.hedera.com/api/v1/transactions/0.0.10977533-1796549393-289236327?scheduled=true): `CONTRACTCALL`, `SUCCESS` (receipts [#19](https://amberagent.vercel.app/?network=mainnet#/r/19) and [#22](https://amberagent.vercel.app/?network=mainnet#/r/22)) | [HashScan](https://hashscan.io/mainnet/schedule/0.0.10979264) |
| A swap Claude proposed on mainnet, refused by the policy | [#26](https://amberagent.vercel.app/?network=mainnet#/r/26): `DENY`, "rateLimit: last swap was 4 s ago; minimum is 600 s" (seven more through [#47](https://amberagent.vercel.app/?network=mainnet#/r/47)) | decisions page |
| Mainnet receipts topic, no admin key, every receipt a decision by Claude Opus 5.5 | [topic 0.0.10977539](https://mainnet.mirrornode.hedera.com/api/v1/topics/0.0.10977539): `admin_key` is `null`; [messages](https://mainnet.mirrornode.hedera.com/api/v1/topics/0.0.10977539/messages): receipts #1, #4, #7, label `model:claude-opus-5-5` | [HashScan](https://hashscan.io/mainnet/topic/0.0.10977539) |
| Mainnet vault: 2 of 2, token associated by co-signature | [account 0.0.10977540](https://mainnet.mirrornode.hedera.com/api/v1/accounts/0.0.10977540), [association](https://mainnet.mirrornode.hedera.com/api/v1/transactions/0.0.10977533-1796494415-453848000): `TOKENASSOCIATE`, `SUCCESS` | [HashScan](https://hashscan.io/mainnet/account/0.0.10977540) |

Receipts larger than one HCS message are split into chunks; the decisions page joins them and
checks the hash and signature of each receipt.

Honest note on the two testnet schedules: they were proof runs with a throwaway approver key, and
the approver signed about one second after the schedule was created. What they show is that
execution happened at the approver's signature, not at creation.

## What happens on each decision

1. **Price**: HBAR/USD from the reserves of the SaucerSwap V1 USDC/HBAR pool on Hedera mainnet
   (public API; [market/price.ts](https://github.com/Eras256/amber-agent/blob/main/agent/src/market/price.ts)). Testnet pool prices mean nothing, so the forecast always uses mainnet data.
2. **Forecast** (deterministic): fast and slow EWMA trend with a strength score, and realized
   volatility of log returns ([forecast.ts](https://github.com/Eras256/amber-agent/blob/main/agent/src/forecast/forecast.ts)).
3. **Value of information, decided by the model**: with only the free data, the model proposes and
   says whether an independent quote, paid over x402, could change that proposal, why, and what the
   quote would have to show. If it buys, the purchase goes through the policy first, and the model
   proposes again with the quote ([proposer.ts](https://github.com/Eras256/amber-agent/blob/main/agent/src/proposer/proposer.ts),
   [x402/buy.ts](https://github.com/Eras256/amber-agent/blob/main/agent/src/x402/buy.ts)). (Scripted runs keep a fixed rule: buy when the market
   is volatile or the signal is ambiguous.)
4. **Proposal**: the model proposes `swap` or `hold`. Its output is validated; bad output becomes a
   `MALFORMED` receipt, never a crash. Only validated numbers from the data seller reach the model.
5. **Policy** (deterministic, no model): ALLOWED, WAIT or DENY ([policy.ts](https://github.com/Eras256/amber-agent/blob/main/agent/src/policy/policy.ts)).
6. **Execution**: the swap is built first and its hash goes into the receipt. In vault mode, every
   swap WAITs: the agent schedules that exact swap and the WAIT receipt carries the `scheduleId`.
   The human approves with ScheduleSign from their own account; the loop then reads the schedule's
   state from the mirror node and publishes `SIGNED`, `ENGINE_ERROR` or `EXPIRED`
   ([saucerswap.ts](https://github.com/Eras256/amber-agent/blob/main/agent/src/exec/saucerswap.ts), [schedule.ts](https://github.com/Eras256/amber-agent/blob/main/agent/src/exec/schedule.ts)).
7. **Receipt**: every outcome is published to HCS, chained to the previous one with `prev`
   ([receipt.ts](https://github.com/Eras256/amber-agent/blob/main/agent/src/receipt/receipt.ts), [receipts-topic.ts](https://github.com/Eras256/amber-agent/blob/main/agent/src/hcs/receipts-topic.ts)).

Outcomes: `ALLOWED`, `SIGNED`, `WAIT`, `DENY`, `HOLD` (the model chose not to act),
`EXPIRED`, `MALFORMED`, `ENGINE_ERROR`.

## The policy

| Rule | Testnet | Mainnet |
| --- | --- | --- |
| Token the agent may buy | SAUCE [`0.0.1183558`](https://hashscan.io/testnet/token/0.0.1183558) | SAUCE [`0.0.731861`](https://hashscan.io/mainnet/token/0.0.731861) |
| Router it may pay | SaucerSwap V1 [`0.0.19264`](https://hashscan.io/testnet/contract/0.0.19264) | SaucerSwap V1 [`0.0.3045981`](https://hashscan.io/mainnet/contract/0.0.3045981) |
| Hard cap per swap | 0.25 USD | 0.25 USD |
| Human approval | above 0.10 USD; every swap in vault mode | every swap; vault mode required |
| Total spend per run (amount plus fees, including the ScheduleCreate fee) | 1 USD | 2 USD by default, 3 USD ceiling in code |
| Rate limit | one swap every 120 s | one swap every 600 s |
| WAIT expires after | 10 min | 30 min |
| x402 data | allowed fee payer and seller only; 0.01 USD per call, 0.20 USD total | off (no seller allowed) |

Limits are set in USD and converted to tinybars once per run. The full config, including the
rate and the approver list, is hashed into `policyHash` on every receipt, so a receipt proves
which limits were active. On mainnet the model must be Claude; other providers are refused in
code. Source: [policy.ts](https://github.com/Eras256/amber-agent/blob/main/agent/src/policy/policy.ts) and [config.ts](https://github.com/Eras256/amber-agent/blob/main/agent/src/config.ts).

## Human approval, before and after the vault

- **Before the vault** (testnet receipts [#27](https://amberagent.vercel.app/#/r/27) to [#32](https://amberagent.vercel.app/#/r/32)): the agent's account had a single key. The
  approver signed `amber-approve-v1:<WAIT receipt hash>` off-chain and our loop checked it. The
  network would have accepted a swap signed by the agent alone. That gap is why the vault exists.
- **With the vault** (current code): the approval is a ScheduleSign on Hedera, paid by the
  approver's own account. The `approve` command loads only the approver key, never the agent key.
  The signed statement is still recorded in the receipts.
- Every WAIT lists the allowed approvers. A forged, unlisted, self-signed or late approval is
  published as `DENY` with the reason.
- The vault must hold the token before its first swap, and neither key alone can associate it:
  the agent prepares a `TokenAssociate`, the approver checks it and co-signs. The approver's
  command refuses anything else (a transfer out, another account, another token).

## Mainnet

Receipts topic [0.0.10977539](https://mainnet.mirrornode.hedera.com/api/v1/topics/0.0.10977539) (no admin key), agent
[0.0.10977533](https://mainnet.mirrornode.hedera.com/api/v1/accounts/0.0.10977533), vault [0.0.10977540](https://mainnet.mirrornode.hedera.com/api/v1/accounts/0.0.10977540)
(2-of-2 KeyList of the agent and the human approver, SAUCE associated by
[co-signature](https://mainnet.mirrornode.hedera.com/api/v1/transactions/0.0.10977533-1796494415-453848000)). Every receipt on this topic is a
decision by Claude Opus 5.5, paid by the mainnet agent ([all messages](https://mainnet.mirrornode.hedera.com/api/v1/topics/0.0.10977539/messages?limit=100)).
Open them on the page with the **Mainnet** switch: [amberagent.vercel.app/?network=mainnet](https://amberagent.vercel.app/?network=mainnet#/decisions).

**The first mainnet swap, approved by a human through the vault (6 Dec 2026):**

| Step | What happened | Record |
| --- | --- | --- |
| 1 | Claude proposed swapping 0.4 HBAR into SAUCE. On mainnet every swap waits, so the policy said WAIT and the agent scheduled that exact swap, paid by the vault | receipt [#19](https://amberagent.vercel.app/?network=mainnet#/r/19), [schedule 0.0.10979264](https://mainnet.mirrornode.hedera.com/api/v1/schedules/0.0.10979264) |
| 2 | The human approver signed it with ScheduleSign from their own account, 39 seconds later | [ScheduleSign](https://mainnet.mirrornode.hedera.com/api/v1/transactions/0.0.10977536-1796549433-330049234) |
| 3 | Hedera ran the swap 1 ns after that signature, out of the vault | [scheduled transaction](https://mainnet.mirrornode.hedera.com/api/v1/transactions/0.0.10977533-1796549393-289236327?scheduled=true): `CONTRACTCALL`, `SUCCESS`, `scheduled: true` |
| 4 | The agent read the schedule and published SIGNED | receipt [#22](https://amberagent.vercel.app/?network=mainnet#/r/22) |

**Then the policy refused the model eight times.** Claude kept proposing small swaps (the forecast
there was calm with a weak uptrend), and each one came before the mainnet rate limit of one swap per
600 s: [#26](https://amberagent.vercel.app/?network=mainnet#/r/26) ("last swap was 4 s ago"), then [#29](https://amberagent.vercel.app/?network=mainnet#/r/29), [#32](https://amberagent.vercel.app/?network=mainnet#/r/32), [#35](https://amberagent.vercel.app/?network=mainnet#/r/35), [#38](https://amberagent.vercel.app/?network=mainnet#/r/38), [#41](https://amberagent.vercel.app/?network=mainnet#/r/41),
[#44](https://amberagent.vercel.app/?network=mainnet#/r/44) and [#47](https://amberagent.vercel.app/?network=mainnet#/r/47) ("505 s ago"). Nothing was signed for any of them.

All 15 mainnet decisions skipped the paid quote, where a fixed rule (buy when the market is volatile
or the trend is flat or weak) would have bought it; x402 purchases are also off on mainnet by policy.
In [#19](https://amberagent.vercel.app/?network=mainnet#/r/19) the model wrote that the quote "could cost up to about 5% of the balance, which is more
than it is worth for a small, human-reviewed trade in a calm market". The first three decisions
([#1](https://amberagent.vercel.app/?network=mainnet#/r/1), [#4](https://amberagent.vercel.app/?network=mainnet#/r/4), [#7](https://amberagent.vercel.app/?network=mainnet#/r/7)) were holds on a flat, zero-strength forecast.

## Hedera services used

| Service | How Amber uses it | Proof |
| --- | --- | --- |
| Consensus Service (HCS) | One topic per network for the decision receipts; submit key = agent key, no admin key | [testnet topic](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389), [messages](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages?limit=25) |
| Scheduled transactions | ScheduleCreate holds each vault swap until the human's ScheduleSign | [schedule 0.0.11740724](https://testnet.mirrornode.hedera.com/api/v1/schedules/0.0.11740724) |
| Accounts and keys | The vault's 2-of-2 KeyList is what enforces the approval | [vault 0.0.11740689](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11740689) |
| Token Service (HTS) | Token association for the vault, co-signed by both keys | [mainnet association](https://mainnet.mirrornode.hedera.com/api/v1/transactions/0.0.10977533-1796494415-453848000) |
| Smart contract calls | Swaps through the SaucerSwap V1 router | [model swap](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796538934-599520978) |
| Mirror node | Schedule state for the loop, and every check on the decisions page | [decisions page](https://amberagent.vercel.app/#/decisions) |
| x402 on Hedera | Paid data calls through the Blocky402 facilitator, gated by the policy | [payment to the seller](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.7162784-1796336234-796925415) |

## Network footprint per agent

Measured on the [testnet topic](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages?limit=100): 33 receipts took 82 HCS
messages by 6 Dec 2026 (a receipt is 2 or 3 chunks).

- One receipts topic and one 2-of-2 vault account per agent, plus one co-signed token
  association per token it may buy.
- 2 to 3 HCS messages for every decision, whether the agent acts or not.
- Per approved swap: one ScheduleCreate, one ScheduleSign from the approver's own account, and
  the scheduled contract call. Each approver is a Hedera account of their own.

## Known issues

- **Testnet [seq 35](https://amberagent.vercel.app/#/r/35) is a wrong `EXPIRED`** for WAIT [27](https://amberagent.vercel.app/#/r/27), which had already been approved and executed
  ([seq 29](https://amberagent.vercel.app/#/r/29) and [32](https://amberagent.vercel.app/#/r/32)). Cause: a loop state bug, fixed in [#27](https://github.com/Eras256/amber-agent/pull/27). The topic is append-only, so the receipt
  stays; the decisions page flags it as a conflicting follow-up.
- Receipts #1 to #39 are scripted or self-tests (see Status).

## Setup

Requirements: Node 20+, a Hedera account with an ECDSA key.

```bash
npm install
# secrets live outside the repo: ~/.amber-keys/hedera-testnet.env
#   HEDERA_OPERATOR_ID=0.0.x
#   HEDERA_OPERATOR_KEY=0x...
#   AMBER_TOPIC_ID=0.0.x             (create one with: npm run -w @amber/agent topic:create)
#   AMBER_APPROVERS=0x...             (public address printed by setup:approver)
#   AMBER_APPROVER_PUBKEY=...         (printed by: approve -- --pubkey)
#   AMBER_VAULT_ID=0.0.x              (printed by setup:vault)
npm run -w @amber/agent setup:associate         # one time: associate SAUCE with the agent account
npm run -w @amber/agent setup:approver          # one time: the human approver key
npm run -w @amber/agent approve -- --pubkey     # the approver's public key, for the vault
npm run -w @amber/agent setup:vault -- 4 --no-seed
npm run -w @amber/agent vault:associate         # agent prepares the token association
npm run -w @amber/agent approve -- --associate  # approver checks and co-signs it
AGENT_LLM_PROVIDER=scripted npm run -w @amber/agent loop -- --ticks 5 --interval 130
npm run -w @amber/agent approve                 # list pending WAITs; add the hash to approve one
npm run -w @amber/web dev                       # the decisions page
npm test
```

Add `--mainnet` to these commands for mainnet; it also needs `AGENT_ALLOW_MAINNET=true`, a vault
and an approver, and `loop -- --mainnet --dry-run` rehearses a run without signing anything.

## After the hackathon

- A network switch on the decisions page (today mainnet opens with `?topic=...&network=mainnet`).
- Run the live model on mainnet within the 2 USD cap, every swap approved by a human.
- More than one approver (for example 2-of-3) using the same KeyList mechanism.
- The same pattern (a deterministic policy before signing, a vault the network enforces, a signed
  receipt for every outcome) can guard any backend or app that moves money, not only an AI agent.
  That is a direction, not something built here.

## Reused vs new

**Reused**

- Public libraries: `@hiero-ledger/sdk`, `@x402/core` and `@x402/hedera`, `@anthropic-ai/sdk`,
  `ethers`, `zod`, and Vite and Vitest for the page and tests. Each is listed in `package.json`
  with its own license.
- The receipt document shape is adapted from
  [decision-receipt-v1](https://github.com/nirium-protocol/nirium-solana/blob/main/docs/decision-receipt-v1.md),
  an open Apache-2.0 spec the team also maintains in another project (Nirium).
  No code was reused; everything in this repo was written during the event.

**New in Amber**

- The vault flow: 2-of-2 KeyList, scheduled swaps settled from the schedule's on-chain state, and
  the co-signed token association.
- Receipt extensions: hash chain (`prev`), `policyHash`, forecast, the model's proposal, the
  decision to buy or skip paid data, the approver list on `WAIT`, the `scheduleId`, signed human
  approvals and the executed transaction, all inside the signed record.
- A receipt for every outcome, refusals and pending approvals included.
- The policy, the forecast and value-of-information decision, the policy-gated x402 buyer, the
  swap executor and the decisions page.

AI usage is documented in [AI_USAGE.md](./AI_USAGE.md); the prompts given to AI tools are in
[prompts/](./prompts/).

---

Experimental; trades only its own team funds; not financial advice; no custody of third-party funds.

Built on Hedera. Not affiliated with, sponsored, or endorsed by Hedera Hashgraph, LLC.
