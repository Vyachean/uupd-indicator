# Development preflight

Use the locked dependencies (`npm ci`) and choose checks for the changed behavior. Run cheap targeted checks first, fix failures locally, and run the unchanged required CI gate before handoff when its prerequisites are available. Report actual results and missing prerequisites; never substitute a synthetic fixture for a Bluefin host check. Do not weaken checks or use CI as the interactive debugging loop.

See [development and testing](docs/development.md#targeted-preflight-and-diagnostics) for commands, isolation, runtime diagnostics and GNOME 51 references. Preserve the smoke tests, screenshot pipeline and release workflows. Inspect rendered artifacts for visual changes. Use existing prepared dependencies and artifacts only while they match the current sources.

Managers: see the [task-setter workflow](docs/task-setter-workflow.md).
