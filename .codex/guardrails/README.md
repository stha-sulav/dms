# DMS guardrail setup

[AGENTS.md](../AGENTS.md#project-guardrails) contains the owner’s rules. The
staged [hooks.json](hooks.json) denies every tool call that reaches Codex’s
`PreToolUse` hook. This includes supported shell, patch, MCP, and local
function calls. The hook applies the same denial to every covered call,
including read-only calls. It returns a fixed message without logging tool
arguments.

## Activate the hook

1. Make sure Node.js is available on the path used by Codex.
2. As the project owner, place a copy of `guardrails/hooks.json` at
   `.codex/hooks.json` in the project root. If there is an existing hook
   configuration, preserve it and add this `PreToolUse` entry.
3. Open a new Codex session for this project and review and trust the hook
   in the client before relying on it.
4. Run the hook verification below in the new session.

While this hook is active, approval in chat leaves the denial in place.
Handle approved local operations manually. Review changes to this policy
before trusting them in Codex.

## Enforcement boundaries

| Operation | Enforcement |
| --- | --- |
| Git and GitHub commands, file creation and deletion, direct database calls, and access outside the project | The hook blocks supported local tool calls before execution. |
| Hosted tools and other invocation paths outside the hook | The owner limits available tools and credentials. A transfer of project data requires approval for the specific destination, purpose, and data. |
| Filesystem access outside the project | Use a sandbox with the intended read and write limits. |
| Database access | Keep credentials out of agent sessions by default and keep production credentials unavailable to agents. For approved direct access, issue a temporary identity limited to the approved database and operations. |
| Database deletion | Exclude deletion, truncation, destructive schema privileges, and indirect paths such as routines that can delete data or permissions that allow the identity to grant itself broader access. |

## Owner verification

- **Hook activation.** Explicitly authorize a harmless in-project tool call,
  such as listing the project root. Confirm that Codex reports the DMS hook
  denial before the call runs. Repeat after reinstalling or changing the
  hook, or switching clients. If the call runs or the hook reports an error,
  pause agent tool use until the check passes. The hook requires client
  support, trust, and a working Node.js command.
- **External transfers.** Review which connectors and network destinations
  the session can reach. For each approved transfer, check the destination
  and the data the tool will send before authorizing it.
- **Temporary database access.** Review the identity's effective privileges,
  including inherited roles and callable routines, before sharing access.
  Check that the permissions match the approved operations and that the
  credentials expire or are revoked when access ends. Verify deletion
  restrictions by reviewing privileges rather than attempting a deletion.

See the [official Codex hook documentation](https://developers.openai.com/de-DE/docs/hooks).
