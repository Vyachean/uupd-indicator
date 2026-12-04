# EGO submission checklist

The extension is intended for GNOME Shell 51; Bluefin is the primary host acceptance target. Publication is not yet approved.

## Review references

- [EGO review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html)
- [GNOME extension best practices](https://gjs.guide/extensions/review-guidelines/best-practices.html)
- [Extension metadata and ZIP format](https://gjs.guide/extensions/overview/anatomy.html)

## Runtime and subprocess rationale

Systemd unit state is read over the system D-Bus. The independent deployment probe uses `bootc status --json` first, then reads the rpm-ostree `org.projectatomic.rpmostree1.Sysroot.Deployments` property directly over system D-Bus. The [upstream interface](https://github.com/coreos/rpm-ostree/blob/main/src/daemon/org.projectatomic.rpmostree1.xml) defines the ordering; the [status command](https://github.com/coreos/rpm-ostree/blob/main/src/app/rpmostree-builtin-status.cxx) serializes the same property. A private-bus test covers the actual GIO request and reply parsing. No equivalent bootc D-Bus interface has been established.

The probe runs at enable, after an observed service completion, and when restart detection is enabled; not in a periodic command loop. The remaining bootc call uses an argv array, no shell, no elevated privileges, a bounded timeout and cancellation. The D-Bus fallback uses a bounded, cancellable property read, not update methods. Missing tools or inconclusive data do not trigger a restart warning. The extension never starts or controls OS updates. No external binaries or development scripts are shipped inside the extension.

## Release checklist (maintainer)

- [ ] Review all submitted JavaScript and corresponding TypeScript personally; understand each external API, its lifecycle and error paths. EGO prohibits AI-generated extensions and permits AI as a learning aid or development tool. This project has used AI-assisted code generation; do not describe it as human-written or assume that review alone guarantees eligibility. The maintainer must assess the actual submission against the current rule and seek reviewer guidance if needed. The maintainer must personally review and approve code and any AI-use notices before upload.
- [ ] Complete real Bluefin GNOME 51 acceptance (#15), missing-provider regression coverage and compatibility documentation (#16).
- [ ] Verify upstream attribution (see NOTICE), including whether any additional copyright or modification notices need preservation; check the original indicator's license/history. The independent fork now uses `uupd-indicator@vyachean.github.io` and the distinct name `Uupd Activity Indicator`; its namespace corresponds to the maintainer's GitHub account. Confirm account control and absence of a conflicting EGO entry before upload. No claim of official affiliation. The README documents one-time migration from `uupd-indicator@projectbluefin.io`, preserving the GSettings schema and requiring the original extension to be disabled first. Use original project names only for factual compatibility and attribution; do not use logos or other third-party branded artwork in submission materials.
- [ ] Confirm the required CI and diagnostic runtime tests pass for the exact submission revision. Inspect the inner ZIP for readable generated JS, metadata, schema, CSS, LICENSE, NOTICE and required modules only. Do not upload a CI wrapper ZIP.
- [ ] Confirm no existing conflicting EGO name/UUID, choose an accurate description and screenshot, and upload manually via https://extensions.gnome.org/upload/. EGO assigns numeric version; the package uses version-name for display. Respond to reviewer feedback.

The package includes GPLv3 and source provenance; neither these additions nor passing CI establishes acceptance by EGO.
