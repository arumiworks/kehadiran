# Test and deploy

| Workflow | Runs                                       | Does                                |
| -------- | ------------------------------------------ | ----------------------------------- |
| Test     | On every pull request, and before a deploy | `pnpm verify`                       |
| Deploy   | On `main`, after Test                      | Deploys Worker `spensada-kehadiran` |

A merge to `main` deploys to the school. Do not auto-merge.

There is no pull-request preview (D-72).
