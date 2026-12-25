// CPU topology detection for Windows 11 + Intel 12th-gen (and newer) hybrid Core CPUs.
//
// Intel 12th-gen hybrid design: only P-cores have Hyper-Threading, E-cores are single-thread.
// Therefore for a hybrid part: logical = 2 * P + E, physical = P + E
//   => P = logical - physical, E = physical - P.
// On this machine (i5-12500H, 12 physical / 16 logical): P = 4, E = 8.
// WMI gives authoritative physical/logical counts on Windows; a model/logical heuristic is
// available synchronously before WMI answers.

import os from 'node:os';
import { execFile } from 'node:child_process';

export function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function computeTopology({ model = '', physicalCores, logicalCores, source = 'manual' }) {
  const logical = Math.max(1, Math.round(Number(logicalCores) || 1));
  let physical = Math.round(Number(physicalCores) || 0);
  if (!Number.isFinite(physical) || physical < 1 || physical > logical) physical = logical;
  let pCores;
  let eCores;
  if (physical < logical) {
    // SMT present. On hybrid Core CPUs only P-cores have SMT.
    pCores = logical - physical;
    eCores = physical - pCores;
    if (pCores <= 0 || eCores < 0) {
      pCores = Math.max(1, Math.round(logical / 2));
      eCores = Math.max(0, physical - pCores);
    }
  } else {
    // No SMT: either non-hybrid or every physical core is single-threaded.
    pCores = physical;
    eCores = 0;
  }
  return {
    model: String(model || '').trim() || 'unknown',
    logicalCores: logical,
    physicalCores: physical,
    pCores,
    eCores,
    isHybrid: eCores > 0 && pCores > 0,
    source,
  };
}

/** Synchronous best-effort estimate from Node's os.cpus(). Refined asynchronously by WMI. */
export function detectTopologySync() {
  const cpus = os.cpus() || [];
  const logical = cpus.length || os.availableParallelism?.() || 1;
  const model = cpus[0]?.model || 'unknown';
  // For 12th-gen Intel with SMT only on P-cores, logical is usually 2*P + E:
  // 16 -> 12 physical (4P+8E), 20 -> 14 physical (6P+8E), 24 -> 16 physical (8P+8E).
  // Start with that estimate; WMI overrides it within a few hundred ms.
  let physical = logical;
  if (/12th Gen Intel\(R\) Core/i.test(model) || /\bi[3579]-12\d{2}/i.test(model)) {
    if (logical >= 24) physical = 16;
    else if (logical >= 20) physical = 14;
    else if (logical >= 16) physical = 12;
    else if (logical >= 12) physical = 8;
    else physical = Math.max(1, Math.round(logical * 0.75));
  }
  return computeTopology({ model, physicalCores: physical, logicalCores: logical, source: 'os-heuristic' });
}

/** Authoritative topology on Windows 11 via CIM (Win32_Processor). */
export function queryWindowsTopology({ timeoutMs = 6000 } = {}) {
  if (process.platform !== 'win32') {
    return Promise.reject(new Error('Windows WMI topology query is only available on win32'));
  }
  const script =
    "$ErrorActionPreference='Stop';" +
    "$p = Get-CimInstance Win32_Processor | Select-Object -First 1 Name,NumberOfCores,NumberOfLogicalProcessors;" +
    "$p | ConvertTo-Json -Compress";
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`WMI query failed: ${error.message}${stderr ? ` (${String(stderr).trim().slice(0, 200)})` : ''}`));
          return;
        }
        try {
          let text = String(stdout || '').replace(/^\uFEFF/, '').trim();
          // Some shells prefix warnings before the JSON object; take the last JSON object line.
          const start = text.lastIndexOf('{');
          const end = text.lastIndexOf('}');
          if (start < 0 || end < start) throw new Error('WMI returned no JSON object');
          const obj = JSON.parse(text.slice(start, end + 1));
          resolve(computeTopology({
            model: obj.Name || 'unknown',
            physicalCores: obj.NumberOfCores,
            logicalCores: obj.NumberOfLogicalProcessors,
            source: 'wmi',
          }));
        } catch (parseError) {
          reject(new Error(`WMI output parse failed: ${parseError.message}`));
        }
      },
    );
  });
}

/** Resolve the authoritative topology asynchronously; resolves to null when unavailable. */
export async function refineTopologyWithWindows(opts) {
  if (process.platform !== 'win32') return null;
  try {
    return await queryWindowsTopology(opts);
  } catch {
    return null;
  }
}

/** Background worker count: use E-cores for background work, keep P-cores for UI/Host latency. */
export function backgroundWorkerCount(topology, maxWorkers = 4, workersEnabled = true) {
  if (!workersEnabled) return 0;
  const cap = clampInt(maxWorkers, 1, 16, 4);
  if (!topology) return Math.min(2, cap);
  if (topology.eCores > 0) return Math.min(cap, topology.eCores);
  // Non-hybrid fallback: leave at least one core for Host/interactive work.
  const spare = Math.max(1, (topology.logicalCores || 2) - 2);
  return Math.min(cap, spare);
}

/** Short human-readable topology summary. */
export function describeTopology(t) {
  if (!t) return 'unknown';
  return `${t.pCores}P${t.eCores > 0 ? `+${t.eCores}E` : ''} / ${t.logicalCores}T — ${t.model} (${t.source})`;
}
