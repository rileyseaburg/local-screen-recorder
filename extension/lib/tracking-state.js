// A review click cannot turn missing OCR measurements into a tracked path.
// Keep this gate shared by the editor and encoder, not just a disabled button.
export function trackingBlockReason(mask) {
  const tracking = mask?.tracking;
  if (!tracking) return '';
  if (tracking.requiresRerun)
    return 'The target text changed. Run Track this text again before review/export.';
  if (tracking.positionCount === 0)
    return 'No motion generated: OCR found no matching positions. Correct the text/start frame and retry, or Undo auto-track to use manual positions.';
  if (tracking.status !== 'lost') return '';
  // Only an explicitly bounded missing-text segment may be acknowledged. An
  // ambiguous/low-confidence result must not export a held last box to clip end.
  if (
    tracking.endedOnMissing &&
    tracking.failure === 'missing' &&
    mask.endExclusive &&
    Number.isFinite(tracking.lostAt) &&
    mask.end <= tracking.lostAt &&
    tracking.positionCount > 0
  )
    return '';
  return 'Tracking stopped before this segment ended. Export is blocked: retry with clearer text or a shorter segment, or Undo auto-track and correct the path manually. Review alone cannot repair missing positions.';
}
