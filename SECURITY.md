# Security policy

## Report a problem privately

Use [GitHub private vulnerability reporting](https://github.com/lestercrafton/latchscribe/security/advisories/new) for suspected permission bypasses, disclosure of private data, or unexpected effects such as a duplicated write or deletion without confirmation. Keep sensitive details out of issues, discussions, pull requests and public CI logs.

Include the affected component, commit or release, platform, expected boundary and observed impact. If possible, describe a minimal local reproduction using invented inputs and a disposable database. Include a seed when relevant. Omit customer details, real drafts, database files, credentials and production traces. If you encounter someone else's data, stop and report the observation without copying or sharing it.

## What the project protects

LatchScribe is an experimental local reference implementation. Prefer the current `main` branch for reproducing reports. Use synthetic or low-risk data. [Blood v0.0.21](https://github.com/anomalyco/blood/blob/v0.0.21/.github/SECURITY.md) is pre-alpha.

- **Public demo.** The web demo and `https://latchscribe.com/mcp` use synthetic fixtures and saved, minimized public APFA observations. They have no connection to your local draft store. Keep private text and credentials off the public endpoint.
- **Local tools.** A trusted operator starts one [stdio bridge](MCP.md) per role. Writers sharing a database share drafts and operation keys. A role grants access without identifying an individual user. An MCP client or model provider may see tool inputs and results.
- **Trusted components.** Keep the interpreter, host, policy binary, CLI, [review desk](DESK.md), launch arguments and database outside an agent's control. Grant the agent only its intended tool interface. Anyone with control of the operator process or database can bypass policy. The host does not sandbox arbitrary code.
- **Approvals and retries.** Only the operator can approve a pending deletion. A stored receipt protects retries of the same local operation. A linear permit applies to one decision in one process. A future external integration would need its own way to resolve uncertain results.
- **Storage and replay.** Local drafts are plaintext. Use a private directory and database, with modes `0700` and `0600` on Unix. Deleting a draft leaves receipts and journal history. Exported traces omit draft text but reveal metadata such as roles, draft IDs, order and budget. Replay checks consistency against a policy and cannot authenticate a history or verify human identity.

For ordinary bugs, use the [public bug form](https://github.com/lestercrafton/latchscribe/issues/new?template=bug.yml) with a synthetic example.
