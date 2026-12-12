import type {
  AnalysisResult,
  CondensedLogSummary,
  ValidationReport,
} from "./schemas.ts";

function parseTs(ts: string): number | null {
  const trimmed = ts.trim();
  const match = trimmed.match(
    /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}:\d{2})(?:[.,]\d+)?(?:Z|\s*UTC)?$/i
  );
  if (!match) return null;
  const epoch = Date.parse(`${match[1]}T${match[2]}Z`);
  return Number.isNaN(epoch) ? null : epoch;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_./:-]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

function buildEvidenceCorpus(condensed: CondensedLogSummary): {
  rawLower: string[];
  tokenSets: Set<string>[];
} {
  const rawLower: string[] = [];
  const tokenSets: Set<string>[] = [];

  for (const p of condensed.patterns) {
    const combined = [p.signature, p.example, p.stack_trace ?? "", p.service, p.level]
      .join(" ")
      .toLowerCase();
    rawLower.push(combined);
    tokenSets.push(new Set(tokenize(combined)));
  }

  return { rawLower, tokenSets };
}

function isEvidenceGrounded(
  evidence: string,
  corpus: { rawLower: string[]; tokenSets: Set<string>[] }
): boolean {
  const ev = evidence.trim().toLowerCase();
  if (!ev) return false;

  for (const chunk of corpus.rawLower) {
    if (chunk.includes(ev)) {
      return true;
    }
  }

  const evTokens = tokenize(ev);
  if (evTokens.length === 0) return false;

  for (const tokenSet of corpus.tokenSets) {
    let overlap = 0;
    for (const tok of evTokens) {
      if (tokenSet.has(tok)) {
        overlap += 1;
      }
    }
    const ratio = overlap / evTokens.length;
    if (overlap >= 2 && ratio >= 0.4) {
      return true;
    }
    if (evTokens.length === 1 && overlap === 1) {
      return true;
    }
  }

  return false;
}

export function validateAnalysis(
  result: AnalysisResult,
  condensed: CondensedLogSummary
): ValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  const knownTimestamps = new Set<string>();
  const epochs: number[] = [];

  for (const p of condensed.patterns) {
    if (p.first_seen) {
      knownTimestamps.add(p.first_seen);
      const ep = parseTs(p.first_seen);
      if (ep !== null) epochs.push(ep);
    }
    if (p.last_seen) {
      knownTimestamps.add(p.last_seen);
      const ep = parseTs(p.last_seen);
      if (ep !== null) epochs.push(ep);
    }
  }
  for (const h of condensed.timeline_hints) {
    knownTimestamps.add(h.time);
    const ep = parseTs(h.time);
    if (ep !== null) epochs.push(ep);
  }
  if (condensed.time_range.start) {
    const ep = parseTs(condensed.time_range.start);
    if (ep !== null) epochs.push(ep);
  }
  if (condensed.time_range.end) {
    const ep = parseTs(condensed.time_range.end);
    if (ep !== null) epochs.push(ep);
  }

  const minEpoch = epochs.length > 0 ? Math.min(...epochs) : null;
  const maxEpoch = epochs.length > 0 ? Math.max(...epochs) : null;

  let prevEpoch: number | null = null;
  for (let i = 0; i < result.timeline.length; i += 1) {
    const item = result.timeline[i];
    const ep = parseTs(item.time);

    if (minEpoch !== null && maxEpoch !== null) {
      if (ep === null) {
        if (!knownTimestamps.has(item.time)) {
          errors.push(
            `Timeline entry #${i + 1} has unparseable or fabricated timestamp "${item.time}".`
          );
        }
      } else if (ep < minEpoch || ep > maxEpoch) {
        errors.push(
          `Timeline entry #${i + 1} timestamp "${item.time}" falls outside log time range (${condensed.time_range.start} to ${condensed.time_range.end}).`
        );
      }
    }

    if (ep !== null && prevEpoch !== null && ep < prevEpoch) {
      errors.push(
        `Timeline is not chronologically ordered at entry #${i + 1} ("${item.time}" precedes previous event).`
      );
    }
    if (ep !== null) {
      prevEpoch = ep;
    }
  }

  const corpus = buildEvidenceCorpus(condensed);
  for (const rc of result.root_causes) {
    if (rc.confidence === "High" && rc.evidence.length === 0) {
      warnings.push(
        `Root cause #${rc.rank} has High confidence without any cited evidence.`
      );
    }
    for (const ev of rc.evidence) {
      if (!isEvidenceGrounded(ev, corpus)) {
        warnings.push(
          `Ungrounded evidence in root cause #${rc.rank}: "${ev.slice(0, 120)}"`
        );
      }
    }
  }

  const isValid = errors.length === 0 && warnings.length === 0;
  return {
    is_valid: errors.length === 0,
    status: isValid ? "GROUNDED" : "REVIEW_REQUIRED",
    errors,
    warnings,
  };
}
