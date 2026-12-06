# Contributing to mrrbox

Contributions are welcome!

## Development

```bash
bun install
bun run typecheck
bun run build
bun test
```

## Guidelines

1. Keep `mrrbox` 100% offline with zero cloud API calls or runtime dependencies.
2. Add fixture CSV tests in `tests/` for every new billing provider column mapping.
