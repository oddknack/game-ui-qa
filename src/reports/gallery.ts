import path from 'node:path'
import type { SuiteSummary } from '../shared/types.js'

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function relHref(outDir: string, file?: string): string | undefined {
  if (!file) return undefined
  return path.relative(outDir, file).split(path.sep).join('/')
}

export function formatSuiteGalleryHtml(summary: SuiteSummary, outDir: string): string {
  const fmtShift = (n: number) => (n > 0 ? '+' + n : String(n))
  const full = summary.items.filter(
    (it) => it.coverage === 'frame' && it.mean !== undefined && it.status !== 'error',
  ).length
  const cards = summary.items
    .map((it) => {
      const imgHref = relHref(outDir, it.triptychFile ?? it.renderFile)
      const renderHref = relHref(outDir, it.renderFile)
      const statusClass =
        it.status === 'pass' ? 'is-pass' : it.status === 'error' ? 'is-error' : 'is-fail'
      const metrics: string[] = []
      if (it.auditStatus !== undefined) {
        const auditText = it.auditStatus + (it.auditIssues ? ` (${it.auditIssues})` : '')
        metrics.push(`<span class="chip">Audit: <b>${escapeHtml(auditText)}</b></span>`)
      }
      if (it.mean !== undefined) {
        metrics.push(`<span class="chip">Mean: <b>${escapeHtml(String(it.mean))}%</b></span>`)
      }
      if (it.peak !== undefined) {
        metrics.push(`<span class="chip">Peak: <b>${escapeHtml(String(it.peak))}%</b></span>`)
      }
      if (it.seamCount !== undefined) {
        metrics.push(`<span class="chip">Seams: <b>${escapeHtml(String(it.seamCount))}</b></span>`)
      }
      if (it.componentsTotal !== undefined) {
        metrics.push(
          `<span class="chip">Components: <b>${it.componentsPassed ?? 0}/${it.componentsTotal}</b></span>`,
        )
      }
      if (it.checksTotal !== undefined) {
        metrics.push(
          `<span class="chip">Rules: <b>${it.checksPassed ?? 0}/${it.checksTotal}</b></span>`,
        )
      }
      if (it.layoutTotal !== undefined) {
        metrics.push(
          `<span class="chip">Layout: <b>${it.layoutPassed ?? 0}/${it.layoutTotal}</b></span>`,
        )
      }
      if (it.alignmentHint) {
        const h = it.alignmentHint
        metrics.push(
          `<span class="chip">Align: <b>dx=${fmtShift(h.actualDx)}, dy=${fmtShift(h.actualDy)} (-&gt;${h.alignedMean}%)</b></span>`,
        )
      }
      if (it.coverage && !it.error)
        metrics.push(
          '<span class="chip">' +
            { frame: 'Full frame', 'no-reference': 'No reference', partial: 'Partial scan' }[
              it.coverage
            ] +
            '</span>',
        )
      const hotspots = (it.hotspots ?? []).map((row) => {
        const hint = row.alignmentHint
        const shift = hint
          ? ' · try (' + fmtShift(hint.actualDx) + ', ' + fmtShift(hint.actualDy) + ') px'
          : ''
        return (
          '<li><code>' +
          escapeHtml(row.selector ?? 'Outside layout') +
          '</code> <b>' +
          row.framePoints.toFixed(3) +
          ' pp</b>' +
          shift +
          '</li>'
        )
      })
      const diagnostics =
        hotspots.length || it.failures?.length
          ? `<details class="diagnostics"><summary>Review findings · ${it.failures?.length ?? 0} failed</summary>
        ${it.failures?.length ? '<p>' + it.failures.map(escapeHtml).join(' · ') + '</p>' : ''}
        ${hotspots.length ? '<strong>Contribution to mean error</strong><ol>' + hotspots.join('') + '</ol>' : ''}
        </details>`
          : ''
      const errHtml = it.error
        ? `<p class="err">${escapeHtml(it.error.split('\n')[0] ?? it.error)}</p>`
        : it.auditSummary?.length
          ? `<ul class="issues">${it.auditSummary.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`
          : ''
      const mediaHtml = imgHref
        ? `<a class="media" href="${escapeHtml(imgHref)}" target="_blank" rel="noopener"><img loading="lazy" src="${escapeHtml(imgHref)}" alt="${escapeHtml(it.id)}" /></a>`
        : ''
      const rawLink =
        renderHref && renderHref !== imgHref
          ? `<a class="raw-link" href="${escapeHtml(renderHref)}" target="_blank" rel="noopener">Render</a>`
          : ''
      const detailHref = relHref(outDir, it.detailFile)
      const detailLink = detailHref
        ? `<a class="raw-link" href="${escapeHtml(detailHref)}" target="_blank" rel="noopener">Details</a>`
        : ''
      const feedbackHref = relHref(outDir, it.feedbackFile)
      const feedbackLink = feedbackHref
        ? `<a class="raw-link" href="${escapeHtml(feedbackHref)}" target="_blank" rel="noopener">Feedback</a>`
        : ''
      const layoutHref = relHref(outDir, it.layoutOverlayFile)
      const layoutLink = layoutHref
        ? `<a class="raw-link" href="${escapeHtml(layoutHref)}" target="_blank" rel="noopener">Layout</a>`
        : ''
      return `<article class="card ${statusClass}" data-status="${escapeHtml(it.status)}" data-frame="${it.coverage === 'frame' && it.mean !== undefined && it.status !== 'error'}">
  <header class="card-head">
    <div class="title-wrap">
      <h2>${escapeHtml(it.id)}</h2>
      <span class="vp">${escapeHtml(it.viewport.join('x'))}</span>
      ${rawLink}
      ${layoutLink}
      ${detailLink}
      ${feedbackLink}
    </div>
    <span class="badge ${statusClass}">${escapeHtml(it.status.toUpperCase())}</span>
  </header>
  <div class="chips">${metrics.join('')}</div>
  ${errHtml}
  ${diagnostics}
  ${mediaHtml}
</article>`
    })
    .join('\n')

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Game UI QA Suite · ${escapeHtml(summary.status.toUpperCase())}</title>
<style>
  :root { color-scheme: dark; --bg: #0f111a; --card: #171b29; --line: #2a314a; --fg: #eef2ff; --muted: #9aa4c2; --pass: #22c55e; --fail: #ef4444; --warn: #f59e0b; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--fg); padding: 20px; }
  .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; padding-bottom: 14px; border-bottom: 1px solid var(--line); }
  .top h1 { margin: 0; font-size: 20px; }
  .stats { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .filters { display: inline-flex; flex-wrap:wrap; gap: 6px; }
  .filters button { cursor: pointer; padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line); background: var(--card); color: var(--fg); font: inherit; font-weight: 600; }
  .filters button.is-active { border-color: #60a5fa; background: #1e3a5f; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%,340px), 1fr)); gap: 16px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
  .card.is-fail, .card.is-error { border-color: rgba(239, 68, 68, 0.55); }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .title-wrap { display: flex; align-items: baseline; gap: 8px; min-width: 0; flex-wrap: wrap; }
  .card-head h2 { margin: 0; font-size: 15px; word-break: break-word; }
  .vp { color: var(--muted); font-size: 12px; }
  .raw-link { color: #93c5fd; font-size: 12px; text-decoration: none; }
  .badge { padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; }
  .badge.is-pass { background: rgba(34, 197, 94, 0.16); color: #86efac; border: 1px solid rgba(34, 197, 94, 0.4); }
  .badge.is-fail, .badge.is-error { background: rgba(239, 68, 68, 0.16); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.45); }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip { background: #101420; border: 1px solid var(--line); border-radius: 6px; padding: 2px 7px; font-size: 12px; color: var(--muted); }
  .chip b { color: var(--fg); }
  .err { margin: 0; padding: 6px 8px; border-radius: 6px; background: rgba(239, 68, 68, 0.14); color: #fecaca; font-size: 12px; }
  .issues { margin: 0; padding: 6px 10px 6px 24px; border-radius: 6px; background: rgba(245, 158, 11, 0.12); color: #fde68a; font-size: 12px; }
  .issues li { margin: 2px 0; }
  .media { display: block; border-radius: 8px; overflow: hidden; background: #090b12; border: 1px solid var(--line); }
  .media img { display: block; width: 100%; height: auto; max-height: 460px; object-fit: contain; }
  .card { min-width:0; overflow-wrap:anywhere; }
  .diagnostics { font-variant-numeric:tabular-nums; font-size:13px; }
  .diagnostics summary { cursor:pointer; color:#93c5fd; }
  .diagnostics ol { padding-left:22px; margin:5px 0; }
  .diagnostics p { margin:8px 0; color:#fcbdbd; }
  .card.is-hidden { display: none; }
</style>
</head>
<body>
<header class="top">
  <div>
    <h1>Game UI QA Suite · ${escapeHtml(summary.status.toUpperCase())}</h1>
    <div class="stats">
      <span class="chip">Passed: <b>${summary.passed}/${summary.total}</b></span>
      <span class="chip">Failed: <b>${summary.failed}</b></span>
      <span class="chip">Duration: <b>${summary.durationMs}ms</b></span>
    </div>
  </div>
  <div class="filters" role="group" aria-label="Filter screens">
    <button type="button" aria-pressed="true" class="is-active" data-filter="all">All (${summary.total})</button>
    <button type="button" aria-pressed="false" data-filter="fail">Failed (${summary.failed})</button>
    <button type="button" aria-pressed="false" data-filter="pass">Passed (${summary.passed})</button>
    <button type="button" aria-pressed="false" data-filter="unscored">No full score (${summary.items.length - full})</button>
  </div>
</header>
<main class="grid">
${cards}
</main>
<script>
  const buttons = Array.from(document.querySelectorAll('[data-filter]'));
  const cards = Array.from(document.querySelectorAll('.card'));
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-filter');
      for (const b of buttons) { b.classList.toggle('is-active', b === btn); b.setAttribute('aria-pressed',String(b===btn)); }
      for (const c of cards) {
        const st = c.getAttribute('data-status');
        const show = mode === 'unscored' ? c.dataset.frame!=='true' : mode === 'all' || (mode === 'pass' ? st === 'pass' : st !== 'pass');
        c.classList.toggle('is-hidden', !show);
      }
    });
  }
</script>
</body>
</html>
`
}
