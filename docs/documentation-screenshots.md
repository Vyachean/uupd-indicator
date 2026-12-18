# Documentation screenshot updates

Successful screenshot captures on trusted `main` runs validate two independent rendered runs and upload the four documentation PNGs as the `documentation-screenshot-candidates` artifact. The follow-up workflow checks that the capture's source SHA is still the current `main`, verifies the expected PNG set, and compares decoded pixels with the published images. Encoding-only changes and pixel-identical candidates are no-ops. Changed PNGs are staged on `automation/documentation-screenshots`; the workflow does not create or update a pull request.

The staging commit includes `Source SHA: <sha>` in its commit message. The workflow checks freshness before candidate comparison and again before push. A candidate that becomes stale is skipped. The branch is shared and may still contain an older candidate after a stale run or a no-op capture, so its existence alone does not mean it is current.

## Manager publication steps

Use the existing authorized GitHub connector to review and publish a candidate:

1. Find the successful **GNOME 51 hosted smoke probe** run on `main` that produced the candidate. Record its source SHA from the run details and confirm that SHA is still the current `main` head. If `main` has advanced, wait for its trusted capture and staging workflow to finish, then start again with that newer run.
2. Inspect the `automation/documentation-screenshots` branch's latest commit. Confirm its `Source SHA` commit-message line exactly matches the successful run's source SHA and current `main`. If it does not match, treat the branch as stale and do not publish it.
3. Compare the four staged PNGs with `main`. If decoded pixels are identical, no documentation update is needed. The staging workflow normally avoids such a commit; this check also catches a stale shared branch.
4. Create or update a pull request from `automation/documentation-screenshots` to `main` using the authorized connector. Keep the four validated PNGs as the candidate changes. Do not merge until the ordinary `pull_request` CI checks pass and the screenshots have had visual review.
5. If the branch is stale or its files do not match the current successful candidate, wait for a fresh trusted `main` capture to replace it. Do not manually copy an old artifact into the shared staging branch.

The pull request is the review boundary: it runs normal CI, which checks the source changes and performs non-publishing screenshot capture. A failed or unavailable screenshot capture remains nonblocking for that CI job; rely on the successful trusted `main` capture and its SHA checks for candidate provenance.
