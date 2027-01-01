# Support

Support is best effort, through [GitHub issues](https://github.com/Congruency-Project-Development/agent-payment-inspector/issues). There is no response-time commitment and no private support channel.

Before opening an issue, read [Understanding results](docs/understanding-results.md).

**Do not post real payment data.** Leave out live payloads, signatures, keys, customer records and unreviewed exports. Reproduce the problem with synthetic values, or describe the shape of the document. A redacted export contains digests that can identify its inputs, so share one only if you accept that.

Useful reports include:

- the version or commit
- the command line tool, browser app or library, and the Node or browser version
- the rule identifiers in the result
- what you expected and why

Report security problems privately, as described in [SECURITY.md](SECURITY.md).

The project covers x402 version 2, the `exact` scheme and EIP-3009 on EVM networks. Requests outside that scope are welcome as evidence of need, but may not be built.
