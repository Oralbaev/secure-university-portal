# Development Workflow & Code Review

Start a focused branch from an up-to-date `main`. For example:

```sh
git switch main
git pull --ff-only
git switch -c feature/grade-validation
```

Make the change and run the relevant [local checks](./pipeline.md#run-checks-locally). Commit the related files, push the feature branch and open a PR targeting `main`. Describe the behavior, test evidence and any security implications. Request review from a teammate familiar with the affected code.

- Disclose AI assistance in the PR template. For [protected paths](./pipeline.md#protected-ai-sandbox-and-delivery-changes), verify the `security-reviewed` label and latest-commit human approval.
- Verify API input validation, authentication, authorized roles, and record ownership for changes touching protected data.
- Check that fixtures, logs, and screenshots contain synthetic values and no secrets.
- Review the required checks on the current PR head. Fix failures, push the update, and request fresh approval when required.

[PR #3](https://github.com/Oralbaev/secure-university-portal/pull/3) added the original CI and Midterm documentation. [PR #6](https://github.com/Oralbaev/secure-university-portal/pull/6) integrated academic records work. Both are historical references. See your current PR for its checks and approval status.
