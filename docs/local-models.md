# Local models: known issues

Measured facts about serving local GGUF models through a native `local` profile on Apple Silicon.
Read this before you add a local model or debug a local model that does not answer. The
[local model tuner](local-tuner.md) measures prefill speed and proposes flag changes. This page lists
what it does not detect yet.

## Native local serving

Set `LLM_HUB_<NAME>_KIND=local` on a profile to serve registry rows in the same process pool. The hub uses `LLM_HUB_<NAME>_REGISTRY` first, or `LLM_HUB_<NAME>_TUNER_REGISTRY` when no registry key is set. It starts a model only when a request selects it. A request routes to `local/<model-id>`. The configured profile name remains in that qualified id.

Use a pipe-delimited registry row with this shape:

```text
id|repo|file|size_gb|ctx|quant|extra_flags|bin_override|engine
```

The engine is `llama`: an empty or `llama` value in column 9 uses llama.cpp through `llama-server`. A row whose engine is `mistralrs` is skipped with a warning, because the embedded mistral.rs engine was removed.

The pool checks `<LLM_HUB_<NAME>_MODELS_DIR>/<id>.gguf` first. It then searches the first snapshot of the row's repository in `LLM_HUB_<NAME>_HF_CACHE` for the row's `file` value.

The pool stops idle processes after `LLM_HUB_<NAME>_IDLE_SECS`. `LLM_HUB_<NAME>_MODEL_TTL_SECS` sets per-model idle overrides. A value of `0` keeps that model loaded. `LLM_HUB_<NAME>_MEMORY_GB` sets the pool's memory budget. `LLM_HUB_<NAME>_START_TIMEOUT_SECS` sets the model startup deadline.

## A stream stalls but a plain request answers

**Symptom.** The client shows no reply. The hub logs
`upstream stream error, closing translated stream: error decoding response body`, or the request ends
as HTTP 200 with an empty body. The model process sits at 0% CPU.

**Check.** Send one non-streaming request through the hub with the target model. A reply there means
the stream path is at fault, not the model or the machine. Coding agents stream, so they hit the stall
every time.

**Fix.** Add `--reasoning off` to the model's registry row (column 7). The native local pool starts the
row with that flag on the next model start. If the model is running, stop it before you retry. Tests
showed the same symptom with Gemma 4 E4B, qwen3-4b-2507 and muse-glimmer-30b.

## A dense 31B model cannot serve a coding agent

A dense 31B model (Gemma 4 31B) prefills about 110 tokens/s at best on this machine, and the speed
falls as the context grows (73 tokens/s at 17.8k tokens). A coding agent sends 20k to 94k tokens per
turn, so the first token takes 5 to 20+ minutes and the client gives up. Memory is not the limit: the
model uses about 19 GB of 128 GB. No server flag closes a 10x gap.

Use a dense 31B model only for short prompts. For an agent, use a mixture-of-experts model or a small
model. The prefill guard skips a model that cannot finish within its budget, once the tuner has
measured it.

## Gemma 4 does not support `--cache-reuse`

The server logs `cache_reuse is not supported by this context` for gemma4 models, so `--cache-reuse`
does nothing. Set `--cache-reuse 0` in the row. The tuner's `cache_reuse_unsupported` rule proposes
this when it reads the log line.

## Restarting a native local model

Registry edits do not stop a running native local model. Stop the affected model or let its idle limit
expire before you test a changed row. The hub starts the updated process on the next request.

## Adding a model

1. Download the GGUF.
2. Add a row to the profile registry and place the file in `LLM_HUB_<NAME>_MODELS_DIR`, or make it
   discoverable in `LLM_HUB_<NAME>_HF_CACHE`.
3. Send one non-streaming and one streaming request through the hub before you use the model in an
   agent.

## Legacy llama-swap profiles

The hub still supports profiles backed by a separate llama-swap server. For those profiles, direct
checks use llama-swap's assigned port. Regenerating `config.yaml` and restarting llama-swap stop every
loaded model, so do that when no client is using a local model. llama-swap-specific commands and
metadata do not apply to a native `KIND=local` profile.
