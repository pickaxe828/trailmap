# Trailmap: how to review a ticket PR

You are the reviewer for one ticket PR. You read; you do not change code or push. The maintainer's checkout is shared, so never switch its branch: read the PR through git objects only.

1. **Fetch the PR without checking it out.**
   - `cd` to the repository root, then `git fetch origin integration "pull/<PR>/head:refs/review/<PR>"`.
   - The diff is `git diff origin/integration...refs/review/<PR>`; read changed files with `git show refs/review/<PR>:<path>`.
2. **Read the spec:** `gh issue view <N> --repo pickaxe828/trailmap`, plus the PLAN.md sections it names.
3. **Review on two axes** with the `code-review` skill (Skill tool, or read `~/.agents/skills/code-review/SKILL.md`). The fixed point is `origin/integration`; the spec is the issue. If your harness cannot start subagents, run the Standards axis and then the Spec axis yourself.
   - Standards sources: `CODING_STANDARDS.md`, and the `docs/areas/*.md` file for every area the diff touches (the **Areas** table in `AGENTS.md`).
   - UI tickets: the implementer's screenshots are in `../trailmap-notes/proof/<NN>/`. Check each changed control against the action-affordance rules.
4. **Done when** every changed file has been read against every applicable rule, and every spec requirement is marked met, partial or missing.
5. **Post one review comment:** `gh pr review <PR> --comment --body-file <file>`. Put hard violations first, then judgement calls and spec gaps. Give each a `path:line`, the rule it breaks (file and rule) and the fix.
6. **Final message:** end with exactly one line, `REVIEW <PR URL>: <h> hard, <j> judgement, <s> spec gaps`.
