# AI assist (Ollama)

AI writing assistant for Overleaf Community Edition, backed by a local
[Ollama](https://ollama.com) server. It gives the editor features similar to
Overleaf's paid AI Assist:

- **Selected text** (floating menu next to the selection → ✨): improve the
  writing, fix spelling and grammar, shorten, expand, paraphrase, make more
  formal, simplify, translate, explain, or any instruction typed by the user.
  The result can replace the selection or be inserted below it.
- **Compile errors** (logs → error → _Suggest fix_): the assistant explains the
  error and proposes the corrected lines, which _Apply fix_ puts in the
  document.
- **AI assistant panel** (rail, robot icon): chat about the open document, and
  generate tables, equations, figures or other LaTeX from a description, or
  continue writing from the cursor. Code blocks of the answers can be inserted
  at the cursor.

Only users who can edit the project can use it. The browser sends the selected
text and some text around the cursor to Overleaf, which sends it to Ollama;
nothing is stored.

## Configuration (server-ce)

| Variable                                 | Description                                                                                                                |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `OVERLEAF_OLLAMA_URL`                    | URL of the Ollama server, e.g. `http://ollama:11434`. Enables the module.                                                  |
| `OVERLEAF_OLLAMA_MODEL`                  | Default model (default `llama3.1:8b`). It must be installed: `ollama pull <model>`.                                        |
| `OVERLEAF_OLLAMA_MODELS`                 | Other models that users can choose, comma-separated.                                                                       |
| `OVERLEAF_OLLAMA_API_KEY`                | Sent as `Authorization: Bearer`, for an Ollama behind an authenticating proxy.                                             |
| `OVERLEAF_OLLAMA_NUM_CTX`                | Context window in tokens (default 8192; Ollama's own default is too small for documents).                                  |
| `OVERLEAF_OLLAMA_TEMPERATURE`            | Sampling temperature (default: the model's).                                                                               |
| `OVERLEAF_OLLAMA_THINK`                  | `true` / `false` to turn reasoning on or off in reasoning models (default: the model's). `<think>` blocks are never shown. |
| `OVERLEAF_OLLAMA_KEEP_ALIVE`             | How long Ollama keeps the model loaded, e.g. `30m`.                                                                        |
| `OVERLEAF_OLLAMA_TIMEOUT`                | Longest request, in seconds (default 300).                                                                                 |
| `OVERLEAF_AI_ASSIST_MAX_INPUT_CHARS`     | Largest selection / message (default 12000 characters).                                                                    |
| `OVERLEAF_AI_ASSIST_MAX_CONTEXT_CHARS`   | Document text around the cursor sent as context (default 6000 characters).                                                 |
| `OVERLEAF_AI_ASSIST_REQUESTS_PER_MINUTE` | Requests per user and minute (default 20).                                                                                 |
| `OVERLEAF_AI_ASSIST_ENABLED`             | `false` disables the module even when `OVERLEAF_OLLAMA_URL` is set.                                                        |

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
