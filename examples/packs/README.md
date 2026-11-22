# arise sample packs

One git repository, three packs, installed the same way as any pack from GitHub. Each directory has an `arise-pack.yaml`, the entries (agents, pipelines, triggers, cron, actions, watchers, webhooks, channels, runtimes), `scripts/`, a README and `tests/` scenarios for `arise pack test`.

| Pack                            | Install source                                     |
| ------------------------------- | -------------------------------------------------- |
| `arise-examples/support-triage` | `github:Fbin243/arise-packs/support-triage@v1.0.0` |
| `arise-examples/data-report`    | `github:Fbin243/arise-packs/data-report@v1.0.0`    |
| `arise-examples/research`       | `github:Fbin243/arise-packs/research@v1.0.0`       |

The three packs are version `1.0.0` in lockstep, so the repository tag `v1.0.0` (created by `arise pack publish`) addresses all of them.

## Publish (not done yet)

The destination is the public repository https://github.com/Fbin243/arise-packs (topic `arise-pack`). The parent publishes only after accepting P11; nothing here has been pushed or tagged remotely. Copy this directory's contents to the repository root, not to another `packs/` wrapper:

```sh
git clone https://github.com/Fbin243/arise-packs.git <clone-of-the-sample-repo>
cp -R examples/packs/. <clone-of-the-sample-repo>/
cd <clone-of-the-sample-repo>
arise pack validate support-triage
arise pack validate data-report
arise pack validate research
arise pack test support-triage
arise pack test data-report
arise pack test research
git add -A
git commit -m "feat: publish sample packs"
arise pack publish support-triage
git push origin main v1.0.0
arise pack add github:Fbin243/arise-packs/support-triage@v1.0.0
arise pack add github:Fbin243/arise-packs/data-report@v1.0.0
arise pack add github:Fbin243/arise-packs/research@v1.0.0
```

Local equivalents that need no GitHub account: `arise pack add ./examples/packs/support-triage`, or a `git init` of this directory followed by `arise pack add git+file:///path/to/repo@v1.0.0#support-triage`. The workspace tests `tests/packs-*.test.ts` do exactly that against a temporary git remote.

All three manifests use version `1.0.0`. `pack publish support-triage` validates that pack and creates one repository-wide `v1.0.0` tag; do not run publish three times with that same tag. The commands above validate and test all three first. A daemon must be running for validate/test/publish; init alone is offline.
