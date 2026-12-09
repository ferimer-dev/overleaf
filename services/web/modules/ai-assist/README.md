# AI assist (Ollama)

AI writing assistant for Overleaf Community Edition, backed by a local
[Ollama](https://ollama.com) server. It gives the editor features similar to
Overleaf's paid AI Assist:

- **Selected text** (✨ button of the editor toolbar, or of the floating menu
  next to the selection when Overleaf's new toolbar is enabled): improve the
  writing, fix spelling and grammar, shorten, expand, paraphrase, make more
  formal, simplify, translate, explain, or any instruction typed by the user.
  The result can replace the selection or be inserted below it. Without a
  selection, the toolbar button opens the assistant panel.
- **Compile errors** (logs → error → _Suggest fix_): the assistant explains the
  error and proposes the corrected lines, which _Apply fix_ puts in the
  document.
- **AI assistant panel** (rail, robot icon): chat about the project. The open
  document is sent whole when it fits (otherwise the part around the cursor).
  With models that support tools (Ollama function calling, e.g. `gemma4`,
  `qwen3`, `llama3.1`), the assistant can **list, read, search, edit and
  create files** of the project. It also generates tables, equations, figures
  or other LaTeX from a description, and continues writing from the cursor.

The tools run in the browser, with the permissions of the user: edits are made
in the editor like the user's own (collaborators see them, Ctrl+Z undoes them,
track changes applies). Each edit is shown as a change to **accept or reject**,
unless the user ticks "Apply changes without asking". The assistant stops
after 25 model calls for one question.

Only users who can edit the project can use it. The browser sends the selected
text and some text around the cursor to Overleaf, which sends it to Ollama;
nothing is stored.

## Configuration (server-ce)

| Variable                                    | Description                                                                                                                |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `OVERLEAF_OLLAMA_URL`                       | URL of the Ollama server, e.g. `http://ollama:11434`. Enables the module.                                                  |
| `OVERLEAF_OLLAMA_MODEL`                     | Default model (default `llama3.1:8b`). It must be installed: `ollama pull <model>`.                                        |
| `OVERLEAF_OLLAMA_MODELS`                    | Other models that users can choose, comma-separated.                                                                       |
| `OVERLEAF_OLLAMA_API_KEY`                   | Sent as `Authorization: Bearer`, for an Ollama behind an authenticating proxy.                                             |
| `OVERLEAF_AI_ASSIST_TOOLS`                  | `false` to disable the tools of the chat (read and edit files).                                                            |
| `OVERLEAF_AI_ASSIST_MAX_DOCUMENT_CHARS`     | Largest open document sent whole to the chat (default 60000 characters).                                                   |
| `OVERLEAF_AI_ASSIST_MAX_CONVERSATION_CHARS` | Longest chat conversation, with tool results (default 120000 characters).                                                  |
| `OVERLEAF_OLLAMA_NUM_CTX`                   | Context window in tokens (default 32768; Ollama's own default is too small for documents and tools).                       |
| `OVERLEAF_OLLAMA_TEMPERATURE`               | Sampling temperature (default: the model's).                                                                               |
| `OVERLEAF_OLLAMA_THINK`                     | `true` / `false` to turn reasoning on or off in reasoning models (default: the model's). `<think>` blocks are never shown. |
| `OVERLEAF_OLLAMA_KEEP_ALIVE`                | How long Ollama keeps the model loaded, e.g. `30m`.                                                                        |
| `OVERLEAF_OLLAMA_TIMEOUT`                   | Longest request, in seconds (default 300).                                                                                 |
| `OVERLEAF_AI_ASSIST_MAX_INPUT_CHARS`        | Largest selection / message (default 12000 characters).                                                                    |
| `OVERLEAF_AI_ASSIST_MAX_CONTEXT_CHARS`      | Document text around the cursor sent as context (default 6000 characters).                                                 |
| `OVERLEAF_AI_ASSIST_REQUESTS_PER_MINUTE`    | Requests per user and minute (default 60; each step of the chat with tools is a request).                                  |
| `OVERLEAF_AI_ASSIST_ENABLED`                | `false` disables the module even when `OVERLEAF_OLLAMA_URL` is set.                                                        |

Models that follow instructions well and know LaTeX give the best results
(e.g. `qwen2.5:7b`, `llama3.1:8b`, `gemma3`, `mistral-small`). Models that only
support completion or embeddings cannot be used.

From the Overleaf container, `localhost` is the container itself. Run Ollama in
a container on the same Docker network (`OVERLEAF_OLLAMA_URL=http://ollama:11434`),
or reach the host with `--add-host=host.docker.internal:host-gateway` and
`OVERLEAF_OLLAMA_URL=http://host.docker.internal:11434`.

Site administrators can check the connection at `/ai-assist/health`.

## Development

```
yarn vitest run modules/ai-assist
```
