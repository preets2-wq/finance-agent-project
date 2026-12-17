# 0004: A read-only chat helper where Claude only explains

## Status

Accepted. Extends ADR 0001; keeps the in-memory-only decision of ADR 0003.

## Context

Owners want to ask questions about their shop in plain words ("why is Week 3 short?", "what if I delay Shah Grain by 10 days?"). A chat can drift into inventing figures or giving advice it has no basis for.

## Decision

- The helper is a tool loop with three read-only tools: `shop_summary`, `make_forecast`, `what_if`. They call the same forecasting code as the dashboard. No tool can change a record, a payment or a file.
- Claude (`claude-haiku-5-5`, low effort) only words what the tools return. The number guard of ADR 0001 applies: a reply may contain only numbers that came from a tool result, the visitor's own typed text, earlier replies, or the fixed system prompt. An invented number triggers one rewrite, then a safe fixed message.
- Shop data is treated as data, not instructions (a supplier named "ignore your rules" stays a name).
- Cost limits: 30 messages per visit, a site-wide daily cap (`CHAT_DAILY_LIMIT`, default 300), at most 12 turns of 1000 characters, at most 6 tool steps per answer.
- Off until credentials exist. On the public site the helper appears only when `ANTHROPIC_API_KEY` is set; locally it also works after `ant auth login`. Without credentials the route answers 503 "The assistant is not switched on yet."
- Errors from Anthropic return a plain 502 with no internals.

## Considered Options

- **Let Claude do the sums**: rejected, breaks ADR 0001.
- **Write tools (record payments, request delays)**: rejected for now; a person must stay in the loop.
- **Chat always on**: rejected; it spends money per message, so it needs a key and limits.

## Consequences

- When on, Anthropic receives the visitor's questions and the figures and supplier names inside tool results, not the uploaded files.
- The limits are in memory and reset on restart.
- Tested only against a fake Claude so far; behaviour with the real model is unverified.
