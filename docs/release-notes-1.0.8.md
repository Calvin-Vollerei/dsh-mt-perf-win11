# Release notes 1.0.8 — DSH 0.4.1-alpha.2 core patch baseline

- Baseline: DSH `0.4.1-alpha.2` (`resources/app.asar`, 250,621,587 B, stock SHA-256 `032a76dbbd74a8a862b786178ad9a024342cd41e1446a880a5dcf4c6417d2d02`).
- The four core bundles were re-based onto the 0.4.1-alpha.2 stock sources while keeping all previous performance patches:
  - `dsh-api-session-controller`: stock 107,886 → final 113,084, SHA-256 `3aa9572288ddc9b01d3714ba2e4d39f73d5f80a7c0f391fd6deb191dadfc93f2`
  - `dsh-client-ui-chat`: stock 584,890 → final 589,170, SHA-256 `ebbd854f8ae33346c52ad7e34e679051028b4b3c8adbd3965b57e9e9d3bbc5b9`
  - `dsh-client-ui-conversation`: stock 766,007 → final 766,860, SHA-256 `2277fad7c868a1f25580fb94a7899688a54c74054d6e681726b5d81897c0f478`
  - `dsh-client-ui-renderer`: stock 66,686 → final 67,141, SHA-256 `9d44951363ec143370753cb41f21fb20f9753bf5a8e657a461240e73d1d662fd`
- `CORE_TARGETS` updated to the alpha.2 stock/final baselines; previous alpha.1 finals are kept in `legacyFinals` for rollback/upgrade continuity.
- Live injection on 2027-01-02 16:52:28 (+08): `app.asar` 250,621,587 → 252,157,846 B; backup at `C:\Users\oxyge\.dsh\dsh-mt-perf-win11\core-backups\app.asar.20270102T085227.bak` (SHA-256 `032a76db…`); record `core-patch.json` with `toSha e460b43e…`.
- Test suite: 78/78 pass, `node scripts/check.mjs` all OK. Restart DSH completely to load the injected bundles.

## Dynamic warmup (2027-01-02)

- Warmup defaults raised: `warmupMinBytes` 8 MB → 2 MB, `warmupMaxSessions` 10 → 50, `warmupMaxBytes` 400 MB → 1 GB; scan candidates 300 → 600.
- Clicking a session row now triggers `POST /api/dsh-mt-perf/warm-session` immediately, without waiting for a scroll; the same session is skipped for 10 minutes after a successful warm.
- Dynamic warmup runs as a priority-1 worker task with 2 MB chunks and at most 8 ms pause; background warmup uses priority 10 and yields to UI activity through `waitForUiIdle()`.
- Client reports throttled `ui-activity` on click/key/wheel/touch; Host records `uiBusyUntil` and pauses background warmup while the UI is busy.
- Verified on 2027-01-02: `status.json` shows 45 files / 366.8 MB warmed, 78/78 tests pass, dynamic warmup unit test passes.
