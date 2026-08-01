# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project

A headless Rust/WASM autocomplete engine with React bindings. The WASM predictor ranks local suggestions per keystroke; optional ONNX, WebLLM (Qwen3), and HTTP providers handle explicit `Tab` completions. OpenTelemetry instrumentation is built in via `src/telemetry.ts`.

## Demo video: keep it current

The README embeds a recording of the autocomplete running in a text box (`docs/media/autocomplete-demo.gif`, generated from `docs/media/autocomplete-demo.webm`). **Regenerate both whenever a change affects what the demo shows** — suggestion behavior, keyboard handling, the demo page UI, or anything else user-visible — and periodically even without such changes, so the recording never drifts from real behavior.

```bash
npm run build:wasm            # only needed if the Rust engine changed
npm run record:demo           # re-records docs/media/autocomplete-demo.webm via Playwright

# Refresh the README GIF from the new recording (requires ffmpeg):
ffmpeg -y -i docs/media/autocomplete-demo.webm \
  -vf "fps=12,scale=960:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4" \
  docs/media/autocomplete-demo.gif
```

After regenerating, spot-check the output (extract a few frames with ffmpeg) to confirm the suggestion panel populates and Tab/Enter acceptance both appear, then commit both media files together.

## Commands

- `npm run dev` — open the browser demo
- `npm run build` — build WASM (needs `wasm-pack`) then TypeScript
- `npm run typecheck` — `tsc --noEmit`
- `npm run test:ts` — TypeScript tests (`tsx --test tests/*.test.ts`)
- `npm run test:rust` — Rust engine tests (`cargo test` in `rust/`)

## Notes

- `dist/` and `pkg/` are build outputs (gitignored); edit `src/` and `rust/` only.
- The demo (`demo/`) drives the WASM bindings directly and does not exercise `src/index.ts`.
- Telemetry must stay a no-op without a registered OTel SDK, and must never record typed text unless `captureInputText` is explicitly enabled.
