# Charsim

Character chat sim. Made by @bye.

Create AI characters, give them a persona, a scenario, and an opening message — then just talk to them. Chat history is stored locally, and every reply stays fully in character.

## Features

- **AI characters** — Design a character with a name, description, persona, scenario, first message, and example exchanges. Chat responses are built from your character's identity and voice.
- **Group chats (rooms)** — Invite several characters into one conversation and watch them talk to each other.
- **Uploading images** — Attach images to your chat messages.
- **Character profiles & tags** — Tag characters by vibe (Male, Female, Silly, Serious, Cute, Funny, Mysterious, Hero, Villain, Fantasy, Sci-Fi, Romantic, Dark) and browse them.
- **Search & explore** — Find characters, see reply totals, and open profiles. Character records and reply counts are stored in the project's SQLite backend.
- **Legacy migration** — The curator can select **Copy legacy data** in the sidebar to copy existing characters and counters. Legacy per-user reply totals are imported and summed for each character. The source records are left unchanged.
- **Reviews** — Rate and leave reviews on characters.
- **User persona** — Set a chat name and persona so characters know who they're talking to.
- **Featured section & bulletin** — A curated homepage carousel and site announcements, managed by the curator.
- **Custom chat settings** — Bring your own OpenAI-compatible proxy endpoint and custom system prompt.

## How character chat works

Every character has a prompt built from your persona, scenario, and example messages. In your replies, use:

- `*` for actions, emotions, or non-verbal cues
- `**` for emphasis or dramatic moments in dialogue
- `{{user}}` and `{{char}}` placeholders in character text get replaced with the actual names

## Chat settings & privacy

Chat history, your user persona, and your custom chat settings are stored locally in your browser (`localStorage`), so they never leave your device. The optional **Advanced settings** panel lets you point chat at your own proxy:

- **Use AI proxy** — Send requests to your own OpenAI-compatible endpoint instead of the built-in model.
  - **Proxy URL** — e.g. `https://your-proxy.example/v1/chat/completions`
  - **API key** — Bearer key for your endpoint
  - **Model** — which model to use
- **Custom prompt** — Extra instructions appended after the character's own prompt. Changes apply to your next message.

These settings only apply on your device and are never uploaded to the site. The app does send your user ID, character ID, and an opaque session ID to record unique chat totals; chat messages themselves stay local.

# Agent Editing Guidelines

Please add a taco emoji comment to prompts.js for every change you make.
