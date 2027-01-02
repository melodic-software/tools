# Glossary

What the nouns mean that libraries, tools and servers share. Schema-owned terms live in their owning schemas: [module manifests](tools/repository-linter/schemas/module.schema.json), [repository linter settings](tools/repository-linter/schemas/settings.schema.json), and [screen feedback logs](tools/screen-feedback/schemas/feedback-log.schema.json).

## Terms

### Harness

An AI coding tool or MCP host client that launches registered MCP servers and mediates user approval. Distinct from the organization term [harness](https://github.com/melodic-software/standards/blob/main/standards/process/automation-glossary.md#harness), an agent CLI runtime that runs a Stage.

### Look

How something appears or sounds, as chosen among design options. In image comparison, the point and zoom that every picture is seen at.

### Module

A library or a tool: one folder with its manifest. Distinct from an [ECMAScript module](https://tc39.es/ecma262/#sec-modules), which is one file of code.

### Preflight

A runtime startup check that verifies required external binaries and capabilities before a command runs, failing fast when required tools are missing or degrading gracefully when optional capabilities are unavailable. Distinct from [gh-preflight](https://github.com/melodic-software/gh-preflight), the local pre-PR repository check CLI.

### Round

A set of options or briefs evaluated together: design questions answered beside a running game, or generated images ranked and picked from one brief.

### Spot

A marked point. In a design answer it says what to keep or change in a picture, video or sound; in a tuning panel it names one value of one subject.

### Target

What a comment or a callout is about: a thing, a point, an area, a drawing or words on a page. The [W3C Web Annotation](https://www.w3.org/TR/annotation-model/#bodies-and-targets) term. In a module's manifest, one part of a module that has its own test command, or a reason for having none.
