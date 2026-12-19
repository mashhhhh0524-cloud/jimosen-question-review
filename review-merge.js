/*
 * Pure helpers for comparing review records (no DOM, no storage).
 * Shared by app.js (JSON import) and cloud-sync.js (cloud merge), and testable in Node.
 *
 * A review record: {judgement, reason, note, revisedQuestion, timestamp, updatedAt?}
 * `timestamp` = when the judgement was first made; `updatedAt` = last edit (falls back to timestamp).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JimosenMerge = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const JUDGEMENTS = ['適切', '不適切', '修正', '保留'];
  const EPOCH = '1970-01-01T00:00:00.000Z';

  function toIso(value) {
    if (!value) return null;
    const t = Date.parse(value);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  function editTime(r) {
    return toIso(r && (r.updatedAt || r.timestamp)) || EPOCH;
  }
  function isValid(r) {
    return !!r && typeof r === 'object' && JUDGEMENTS.includes(r.judgement);
  }
  function normalize(r) {
    const timestamp = toIso(r.timestamp) || toIso(r.updatedAt) || EPOCH;
    return {
      judgement: r.judgement,
      reason: String(r.reason || ''),
      note: String(r.note || ''),
      revisedQuestion: String(r.revisedQuestion || ''),
      timestamp,
      updatedAt: toIso(r.updatedAt) || timestamp,
    };
  }
  function sameContent(a, b) {
    return a.judgement === b.judgement
      && String(a.reason || '') === String(b.reason || '')
      && String(a.note || '') === String(b.note || '')
      && String(a.revisedQuestion || '') === String(b.revisedQuestion || '');
  }

  /**
   * Compare incoming reviews against a base (the data that would be overwritten).
   * @param {Object} incoming  {questionId: review}
   * @param {Object} base      {questionId: review}
   * @param {Object} baseTombstones {questionId: isoDeletedAt}
   * @param {(id:string)=>boolean} isKnown  whether the question exists (bank or importable definition)
   * Returns lists of question ids:
   *   added          not in base -> safe to add
   *   identical      same content -> nothing to do (re-import of the same file lands here)
   *   incomingNewer  differs and incoming was edited later -> overwrite only with explicit consent
   *   baseNewer      differs and base is newer (or deleted later) -> keep base
   *   unknown        question not found -> skipped
   *   invalid        malformed record -> skipped
   */
  function classify(incoming, base, baseTombstones, isKnown) {
    const out = { added: [], identical: [], incomingNewer: [], baseNewer: [], unknown: [], invalid: [] };
    const tombs = baseTombstones || {};
    for (const [id, raw] of Object.entries(incoming || {})) {
      if (!isValid(raw)) { out.invalid.push(id); continue; }
      if (isKnown && !isKnown(id)) { out.unknown.push(id); continue; }
      const inc = normalize(raw);
      const cur = base && base[id];
      if (cur) {
        if (sameContent(inc, cur)) out.identical.push(id);
        else if (editTime(inc) > editTime(cur)) out.incomingNewer.push(id);
        else out.baseNewer.push(id);
      } else if (tombs[id] && toIso(tombs[id]) >= editTime(inc)) {
        out.baseNewer.push(id);
      } else {
        out.added.push(id);
      }
    }
    return out;
  }

  return { JUDGEMENTS, EPOCH, toIso, editTime, isValid, normalize, sameContent, classify };
});
