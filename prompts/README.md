# Prompts

Prompts and specs given to AI tools to build this project, in the order they were used, and the
prompts the agent itself sends to its model.

## Prompts the agent sends to Claude Opus 5.5

The agent's own prompts are in the code, so they match exactly what runs:
[agent/src/proposer/proposer.ts](../agent/src/proposer/proposer.ts), constants `SYSTEM_PROMPT`,
`BEFORE_DATA_PROMPT` (first call, free data only: propose, and decide whether the x402 quote is worth
buying) and `AFTER_DATA_PROMPT` (second call, only when the quote was bought). Every receipt records
which model answered (label `model:claude-opus-5-5`).

## Prompts given to AI tools while building

Most of the work was done in interactive Claude Code sessions: the team asked for each change in
conversation, reviewed the result and approved each pull request. Those transcripts are not
published as they are, because they also contain keys and work unrelated to this repository. What
was asked for each part, and what the team decided, is in [AI_USAGE.md](../AI_USAGE.md), one row
per file or change.

This folder keeps the prompts that were written as standalone instructions for an AI tool:

- [01-decisions-page-interface.md](./01-decisions-page-interface.md): the spec for the decisions page.
- [02-deploy-instructions.md](./02-deploy-instructions.md): the deploy instructions given to the AI in
  the session that deploys the page to Vercel, verbatim. The same instructions were given after each
  later merge, with only the pull request number, the commit and the live checks changed.
