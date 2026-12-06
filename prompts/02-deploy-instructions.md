# Deploy instructions (6 Dec 2026)

Given, verbatim, to the AI in the teammate's session that owns the Vercel project, after each merge.
Written by Claude Code in the other teammate's session. The AI stopped once when the merge it was
told to expect was not the head of main, and asked before continuing; that is the intended behavior.

## After #39

```
Deploy Amber's page to production on Monse's Vercel. Before anything else:
1. In the amber-agent clone: git fetch origin && git checkout main && git reset --hard origin/main
2. git log -1 --format='%H %s' — it must be the merge of PR #39, and web/src/proofs.ts must exist. If not, stop and report.
3. vercel whoami — it must be Monse's account, the one that owns the amber-agent project (amber-agent-ebon.vercel.app). If not, stop and report; don't switch accounts on your own.
4. vercel env ls production — it must have VITE_AMBER_NETWORK=testnet, VITE_AMBER_TOPIC_ID=0.0.11718389, VITE_AMBER_AGENT_ACCOUNT=0.0.11718367. If any is missing, add it with printf "%s" "value" | vercel env add NAME production (never echo).
5. npm ci && npm test -w @amber/web
6. vercel --prod
7. Check it live without trusting the CLI message:
   - curl -s https://amber-agent-ebon.vercel.app | grep -c "Check every claim"  (must be 1 or more)
   - find the JS bundle name in that HTML and grep it for "Try to fake this receipt" and "Check every claim yourself"
   - open https://amber-agent-ebon.vercel.app/#/decisions and confirm the rows say PASS without pressing anything
Report the commit, the deployment URL and those three checks.
```

## After #41

```
PR #41 is merged now: main is 115748d (Merge pull request #41). Go ahead:
1. Deploy: git fetch origin && git checkout main && git reset --hard origin/main; git log -1 must be 115748d. vercel whoami must be Monse's account. npm ci && npm test -w @amber/web && vercel --prod.
2. Check live on https://amberagent.vercel.app (don't trust the CLI message):
   - after it loads, the page says "Live on Hedera mainnet and testnet" and shows a section "On Hedera mainnet" with 3 receipts marked PASS (grep the JS bundle for "On Hedera mainnet");
   - on https://amberagent.vercel.app/#/r/74, "Change the amount to 1,000 HBAR" shows a red "FAIL - the edited copy does not verify";
   - https://amberagent.vercel.app/#/decisions shows every row PASS without pressing anything.
3. Fork sync is optional now (the original repo is linked on ETHGlobal). If your watcher syncs it, fine; just confirm both main SHAs match.
Report the deployment URL and each check.
```

## After later merges

The same instructions were given after each later merge (the logo, the responsive fixes, the menu,
the outcome cards, the hero animation, the export, the network switch and the mainnet run), with
only the pull request number, the expected commit and the live checks changed. Each time the AI
checked the account, reset to the merged commit, ran the tests, deployed, and checked the live page.
