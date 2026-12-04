# GNOME technical review notes

The extension is intended for GNOME Shell 51; Bluefin is the primary host acceptance target. These notes are retained as technical guidance. Publication is independent of EGO; see [release process](independent-release.md).

## Review references

- [EGO review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html)
- [GNOME extension best practices](https://gjs.guide/extensions/review-guidelines/best-practices.html)
- [Extension metadata and ZIP format](https://gjs.guide/extensions/overview/anatomy.html)

## Runtime and subprocess rationale

Systemd unit state is read over the system D-Bus. The independent deployment probe uses `bootc status --json` first, then reads the rpm-ostree `org.projectatomic.rpmostree1.Sysroot.Deployments` property directly over system D-Bus. The [upstream interface](https://github.com/coreos/rpm-ostree/blob/main/src/daemon/org.projectatomic.rpmostree1.xml) defines the ordering; the [status command](https://github.com/coreos/rpm-ostree/blob/main/src/app/rpmostree-builtin-status.cxx) serializes the same property. A private-bus test covers the actual GIO request and reply parsing. No equivalent bootc D-Bus interface has been established.

The probe runs at enable, after an observed service completion, and when restart detection is enabled; not in a periodic command loop. The remaining bootc call uses an argv array, no shell, no elevated privileges, a bounded timeout and cancellation. The D-Bus fallback uses a bounded, cancellable property read, not update methods. Missing tools or inconclusive data do not trigger a restart warning. The extension never starts or controls OS updates. No external binaries or development scripts are shipped inside the extension.

## Release policy

EGO submission is not planned. Independent release requirements, including maintainer review, GPL compliance and host acceptance, are in [independent release process](independent-release.md).
