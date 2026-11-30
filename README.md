# AI News Briefing Automation

A small **AI-assisted automation project** that gathers public feed candidates, requests a sourced AI/software briefing, and provides a separate Google Apps Script relay for Telegram delivery.

The implementation was primarily created with AI tools. I configured and used the automation; I did not personally write its implementation. It is a supporting automation example, not a major original software-engineering project.

## Components and boundaries

| File | Role |
| --- | --- |
| `news_update.py` | Fetches RSS/Atom feeds concurrently, filters by publication time, removes duplicate URLs, and prints candidate stories with an editorial prompt. |
| `generate_briefing.py` | Uses the OpenAI Responses API and web search to generate a Markdown briefing with source links. Requires your own API key. |
| `telegram_relay.gs` | Reads a ready edition from its bound Google Doc, pairs a Telegram owner, and handles subscriptions, delivery batches, and rate-limit retries. |

**There is no document-writing bridge in this repository.** Generating text in Python does not automatically put it in the Google Doc. Copy a reviewed briefing into the bound document or implement that bridge separately. Scheduling and deployed services from the original setup are not exported here.

## Python usage

Python 3.11 or newer is sufficient; the Python code uses the standard library.

```bash
python3 news_update.py --hours 72 > candidates.txt
```

For generation, set `OPENAI_API_KEY` in your environment and optionally `OPENAI_MODEL`, then run:

```bash
python3 generate_briefing.py > briefing.md
```

`.env.example` lists the keys but is **not loaded automatically**. Use your shell or a secret manager. API generation and web search can incur charges; the feed-only command does not call OpenAI. This repository does not enable scheduled execution by default.

## Optional Telegram relay

1. Create your own bot. Replace `YOUR_BOT_USERNAME` in `telegram_relay.gs` with its username, without `@`.
2. Attach the script to a Google Doc and add `TELEGRAM_BOT_TOKEN` through Apps Script's **Script Properties**, never in source. The example property file is a key reference, not a deployment export.
3. Run `pairTelegramBot`, follow its private pairing link, then run it again. Pairing installs a delivery trigger; do this only when you intend to activate your own relay.
4. Put a reviewed edition in the bound document beginning with `NEWS UPDATE READY YYYY-MM-DD`, followed by a newline and the briefing. That edition is restricted to the paired owner. Use `NEWS UPDATE PUBLIC READY YYYY-MM-DD` only when you intend delivery to subscribers.

The configured timezone is Asia/Tehran. Bot delivery and pairing are not exercised by the offline checks in this repository.

## Limitations

- AI summaries and links need editorial review; prompt instructions do not guarantee factual accuracy.
- Feed availability, publication dates, model access and API/tool support can change.
- Delivery can be retried after partial failure, so this is not an exactly-once messaging system.
- Subscriber identifiers live in Script Properties. Do not export them, document contents or deployment settings into this repository.
- The example publishes no live bot address, chat IDs, credentials or generated briefings.

## Offline checks

```bash
python3 -m unittest discover -s tests -v
```

These checks use synthetic RSS/Atom data and API-response objects. They do not contact providers or send Telegram messages.
