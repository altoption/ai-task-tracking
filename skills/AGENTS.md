# skills/: the agent skill shipped with the product

- `ai-task-tracking/SKILL.md` is the one source of agent-facing workflow text: its workflow section becomes every
  tool's guidance and the instructions setup writes into other tools. Change wording here, not in copies.
- It stays under 150 lines and covers workflow, errors and install (`tests/skill.test.ts`).
- A wording change is a surface change: re-run `tests/mcp/surface.test.ts` (accept with `-u` after reading the
  diff) and consider `scripts/agent-eval.sh`.
