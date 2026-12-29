# Manual Context Mode cleanup checklist

Do not run `ctx_purge` through this package. Before an authorized manual cleanup, check each item:

- [ ] Keep the chosen project or session's important conclusions in `outputs/task_state.md`.
- [ ] Record the supporting report and log locations in `outputs/evidence_index.md`.
- [ ] Create and verify a local SQLite backup using SQLite's backup API.
- [ ] Confirm the selected data is older than the chosen manual retention period, initially 30 days.
- [ ] Confirm the exact Context Mode project, source, or session target to remove.
- [ ] Run the Context Mode `ctx_purge` action manually and inspect its result.
- [ ] Run Context Mode `ctx_doctor` afterward and update the task and evidence records.
