# Documentation screenshot candidates

Successful trusted `main` screenshot runs validate captures and, when their decoded pixels differ from the README images, stage them on `automation/documentation-screenshots-candidates`. The automation records the source `main` SHA in the staging commit and uses an explicit force-with-lease when updating that branch. It does not create or update a pull request. Staging branches are not manager-owned PR branches, so candidate pushes do not start PR checks or require approval.

## Manager publication steps

Use the existing authorized GitHub integration to inspect the latest successful **GNOME 51 hosted smoke probe** run on `main` and its uploaded `documentation-screenshot-candidates` artifact. Then:

1. Read the source SHA from that successful run and the `Source-SHA` trailer in the staging branch commit. They must match. Confirm the source SHA is still the current `main` tip. If `main` has advanced, treat the candidate as stale: do not publish it; wait for a successful run and candidate staged from the new tip.
2. Verify that the staging commit's parent is that current `main` SHA and that its complete diff contains only these five paths: `screenshots/screenshot1.png`, `screenshots/screenshot2.png`, `screenshots/screenshot3.png`, `screenshots/screenshot-reboot-required-indicator.png`, and `screenshots/screenshot-preferences.png`. Inspect all five images and compare decoded pixels with the current `main` screenshots. If all pixels match, there is no change to publish; report the no-op and do not open a PR.
3. Use the existing GitHub integration's `create_branch` connector to create a manager-owned branch directly at the verified staging commit SHA. This preserves the validated candidate commit without copying PNGs. Include the source SHA and successful run link in the PR description.
4. Open or update a PR from the manager-owned branch to `main`. Allow normal `pull_request` CI to run and pass on the PR head. Review the rendered images and surrounding README content visually, then merge only through the repository's normal review and merge process.
5. If the source SHA changes before the PR is ready, discard the stale candidate and repeat from a successful run based on the current `main` tip. Never refresh the staging branch manually or publish a candidate whose source SHA cannot be verified.

The candidate comparison is an optimization for no-op detection; the PR diff and visual review remain required. Existing branch protections and CI acceptance apply unchanged. This process uses the existing GitHub integration and requires no additional credentials or owner Actions approval.
